import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { StreamEvidence } from "../receipts/types.js";
import { redact } from "../utils/redact.js";
import { ProcessTreeTracker } from "./processTree.js";
import { resolveCleanup } from "./supervisorMode.js";
import { resolveCommand } from "./winShim.js";

/** Extra bytes kept around each cut so a secret straddling it can still be recognised. */
const MARGIN = 4096;
const FULL_LOG_LIMIT = 10 * 1024 * 1024;
const KILL_GRACE_MS = 1000;

class Capture {
  private readonly hash = createHash("sha256");
  private head: Buffer[] = [];
  private headBytes = 0;
  private tail = Buffer.alloc(0);
  private full: Buffer[] = [];
  private fullBytes = 0;
  private total = 0;

  constructor(
    private readonly limit: number,
    private readonly retainFull: boolean,
  ) {}

  add(chunk: Buffer): void {
    this.hash.update(chunk);
    this.total += chunk.length;
    const size = this.limit + MARGIN;
    if (this.headBytes < size) {
      const part = Buffer.from(chunk.subarray(0, size - this.headBytes));
      this.head.push(part);
      this.headBytes += part.length;
    }
    this.tail = Buffer.concat([this.tail, chunk.subarray(-size)]).subarray(-size);
    if (this.retainFull && this.fullBytes < FULL_LOG_LIMIT) {
      const part = Buffer.from(chunk.subarray(0, FULL_LOG_LIMIT - this.fullBytes));
      this.full.push(part);
      this.fullBytes += part.length;
    }
  }

  evidence(clean: (s: string) => string): StreamEvidence {
    const sha256 = this.hash.digest("hex");
    const head = clean(Buffer.concat(this.head).toString("utf8"));
    if (this.total <= this.limit) return { excerpt: head, bytes: this.total, truncated: false, sha256 };

    const half = Math.floor(this.limit / 2);
    const complete = this.total <= this.limit + MARGIN; // head then holds the whole stream
    const tail = complete ? head : clean(this.tail.toString("utf8"));
    const headEnd = complete ? half : Math.max(0, Math.min(half, head.length - MARGIN));
    const tailStart = complete ? tail.length - half : Math.max(MARGIN, tail.length - half);
    const excerpt = `${head.slice(0, headEnd)}\n...[truncated: ${this.total} bytes total]...\n${tail.slice(Math.max(0, tailStart))}`;
    return { excerpt, bytes: this.total, truncated: true, sha256 };
  }

  fullText(clean: (s: string) => string): string {
    const cut = this.total > this.fullBytes ? "\n...[log cut at 10 MiB]...\n" : "";
    return clean(Buffer.concat(this.full).toString("utf8")) + cut;
  }
}

export interface ExecRequest {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxOutputBytes: number;
  retainFullLogs: boolean;
  secrets: string[];
  secretKeys?: string[];
  clean?: (s: string) => string;
  signal?: AbortSignal;
}

/** Grace for the supervisor to forward the signal, escalate, sweep and exit. */
const SUPERVISOR_GRACE_MS = 2500;

export const SIGNAL_NAMES: Record<number, string> = {
  1: "SIGHUP",
  2: "SIGINT",
  3: "SIGQUIT",
  4: "SIGILL",
  5: "SIGTRAP",
  6: "SIGABRT",
  7: "SIGBUS",
  8: "SIGFPE",
  9: "SIGKILL",
  10: "SIGUSR1",
  11: "SIGSEGV",
  12: "SIGUSR2",
  13: "SIGPIPE",
  14: "SIGALRM",
  15: "SIGTERM",
  24: "SIGXCPU",
  25: "SIGXFSZ",
  26: "SIGVTALRM",
  27: "SIGPROF",
  28: "SIGWINCH",
  29: "SIGIO",
  30: "SIGPWR",
  31: "SIGSYS",
};

export interface ExecResult {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  interrupted: boolean;
  spawnError: string | null;
  /** True when the command ran under the subreaper supervisor. */
  supervised: boolean;
  /**
   * True when the supervisor process itself died by a signal (F-02): its sweep
   * and backstop never ran, so descendant cleanup cannot be established.
   */
  supervisorKilled: boolean;
  durationMs: number;
  stdout: StreamEvidence;
  stderr: StreamEvidence;
  fullStdout: string | null;
  fullStderr: string | null;
}

/** Runs one program without a shell, in its own process group. This is NOT a sandbox. */
export function execute(request: ExecRequest): Promise<ExecResult> {
  const started = performance.now();
  const out = new Capture(request.maxOutputBytes, request.retainFullLogs);
  const err = new Capture(request.maxOutputBytes, request.retainFullLogs);
  const clean = (s: string) => (request.clean ?? ((x) => x))(redact(s, request.secrets, request.secretKeys ?? []));

  return new Promise((resolve) => {
    let timedOut = false;
    let interrupted = false;
    let done = false;
    let killTimer: NodeJS.Timeout | undefined;
    let drainTimer: NodeJS.Timeout | undefined;

    const finish = (exitCode: number | null, signal: string | null, spawnError: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      clearTimeout(drainTimer);
      request.signal?.removeEventListener("abort", onAbort);
      tracker.stop();
      tracker.killAll();
      resolve({
        exitCode,
        signal,
        timedOut,
        interrupted,
        spawnError,
        supervised: supervisor !== null,
        supervisorKilled: supervisor !== null && signal !== null,
        durationMs: Math.round(performance.now() - started),
        fullStdout: request.retainFullLogs ? out.fullText(clean) : null,
        fullStderr: request.retainFullLogs ? err.fullText(clean) : null,
        stdout: out.evidence(clean),
        stderr: err.evidence(clean),
      });
    };

    // Catches descendants that leave the process group (setsid); see processTree.ts for races.
    const tracker = new ProcessTreeTracker(-1);
    const supervisor = resolveCleanup().path;
    let child: ReturnType<typeof spawn>;
    const killGroup = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        // The group is already gone.
      }
    };
    const terminate = () => {
      if (supervisor) {
        // The supervisor forwards the signal to the command's process group,
        // escalates to SIGKILL internally, sweeps reparented descendants and
        // exits. Signal the supervisor process only; its group holds nothing
        // else that matters, and killing it early would cut the sweep short.
        try {
          process.kill(child.pid as number, "SIGTERM");
        } catch {
          // Already gone.
        }
        killTimer = setTimeout(() => {
          try {
            process.kill(child.pid as number, "SIGKILL");
          } catch {
            // Already gone.
          }
        }, SUPERVISOR_GRACE_MS);
        return;
      }
      killGroup("SIGTERM");
      killTimer = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
    };
    const onAbort = () => {
      interrupted = true;
      terminate();
    };
    let timer: NodeJS.Timeout | undefined;

    // Execution paths (R1-1/R1-2):
    // - Supervised (Linux default): the supervisor opens the candidate itself,
    //   validates its format through that descriptor and fexecve()s the same
    //   descriptor — no execvp, no /bin/sh fallback, and no path-based
    //   validation/execution race for the executed file.
    // - Unsupervised (fallback mode): libuv spawns via execvp. The format
    //   validation done earlier (schedule.resolveExecutable) is pre-spawn and
    //   NOT atomic with the exec: a file replaced in that window could be
    //   ENOEXEC-rejected and then shell-wrapped by glibc's fallback. This is
    //   a documented residual limitation (docs/trust-boundary.md, R1-2); the
    //   strict ELF validation narrows it but cannot close it from userspace.
    try {
      const [command, commandArgs] = resolveCommand(request.executable, request.args);
      child = spawn(
        supervisor ?? command,
        supervisor
          ? ["--timeout-ms", String(request.timeoutMs), "--", request.executable, ...request.args]
          : commandArgs,
        {
          cwd: request.cwd,
          env: request.env,
          shell: false,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } catch (error) {
      finish(null, null, (error as Error).message);
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, request.timeoutMs);
    request.signal?.addEventListener("abort", onAbort, { once: true });

    tracker.setRoot(child.pid);
    tracker.start();
    child.stdout?.on("data", (c: Buffer) => out.add(c));
    child.stderr?.on("data", (c: Buffer) => err.add(c));
    child.on("error", (error) => finish(null, null, error.message));
    child.on("exit", (code, signal) => {
      if (!supervisor) killGroup("SIGKILL"); // reap anything the command left running in its group
      // A descendant that left the group could hold the pipes open forever.
      drainTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(code, signal, null);
      }, KILL_GRACE_MS);
    });
    child.on("close", (code, signal) => finish(code, signal, null));
  });
}
