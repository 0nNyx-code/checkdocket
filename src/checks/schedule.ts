import { accessSync, constants, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import type { CheckConfig, Config } from "../config/types.js";
import { countTests } from "../evidence/testCounts.js";
import { execute, SIGNAL_NAMES } from "../executor/run.js";
import type { CheckResult, CheckStatus, Finding } from "../receipts/types.js";
import { validateExecutable } from "../utils/execFormat.js";
import { isInside } from "../utils/fs.js";
import { redact } from "../utils/redact.js";

export const ENV_ALLOWLIST = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TERM", "CI", "NO_COLOR"];

export interface ScheduleOptions {
  root: string;
  config: Config;
  execute: boolean;
  skip: ReadonlySet<string>;
  signal?: AbortSignal;
  onCheckStart?: (check: CheckConfig, index: number, total: number) => void;
}

export interface ScheduledCheck {
  result: CheckResult;
  logs: { stream: "stdout" | "stderr"; text: string }[];
  /** Run-level findings produced by this check (supervisor death, a run without tests). */
  findings: Finding[];
}

/** F-01/R1-1: refuse files that are not a valid ELF binary or a usable
 *  shebang script. A file the kernel would reject with ENOEXEC (malformed or
 *  wrong-architecture ELF, format-less text) must never reach an exec path
 *  where glibc's execvp could silently run its contents through /bin/sh. The
 *  supervised path is fallback-free by construction (the supervisor fexecve()s
 *  a descriptor it validated); this pre-spawn gate protects the unsupervised
 *  path, where libuv still spawns via execvp (see docs/trust-boundary.md, R1-2
 *  for the residual validation/execution race). */
const FORMAT_REFUSAL = (name: string, detail?: string) =>
  `executable ${JSON.stringify(name)} is not an ELF binary or a shebang script${detail ? ` (${detail})` : ""}; refusing the implicit /bin/sh fallback`;

const isExecutableFile = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

type Resolved = { path: string } | { status: CheckStatus; reason: string };

/** Relative PATH entries and entries inside the repository are skipped, so repository files cannot shadow a bare command name. */
export function resolveExecutable(root: string, cwd: string, name: string, pathEnv: string): Resolved {
  if (name.includes("/")) {
    const path = resolve(cwd, name);
    if (!isExecutableFile(path)) return { status: "ERROR", reason: `executable not found or not runnable: ${name}` };
    if (!isAbsolute(name) && !isInside(root, realpathSync(path))) {
      return { status: "BLOCKED", reason: "relative executable resolves outside the repository" };
    }
    const format = validateExecutable(path);
    if (!format.ok) return { status: "BLOCKED", reason: FORMAT_REFUSAL(name, format.reason) };
    return { path };
  }
  for (const dir of pathEnv.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      continue;
    }
    if (isInside(root, real)) continue; // a directory of the repository must not shadow a command
    if (isExecutableFile(join(dir, name))) {
      // First PATH match wins, as execvp would resolve it; if that file is not
      // a valid ELF binary or usable shebang script we refuse loudly instead of
      // letting the shell fallback reinterpret it.
      const candidate = join(dir, name);
      const format = validateExecutable(candidate);
      if (!format.ok) return { status: "BLOCKED", reason: FORMAT_REFUSAL(name, format.reason) };
      return { path: candidate };
    }
  }
  return { status: "ERROR", reason: `executable not found on PATH: ${name}` };
}

function resolveWorkingDirectory(root: string, dir: string): Resolved {
  try {
    const path = realpathSync(resolve(root, dir));
    if (!isInside(root, path)) {
      return { status: "BLOCKED", reason: "working directory resolves outside the repository (symlink?)" };
    }
    if (!statSync(path).isDirectory()) return { status: "ERROR", reason: "working directory is not a directory" };
    return { path };
  } catch {
    return { status: "ERROR", reason: "working directory does not exist" };
  }
}

/**
 * Exit code 0 is not evidence that tests passed: several runners exit 0 when
 * a filter or glob matches nothing, and a pipe can hide a failing status. Only
 * recognised output is judged; an unknown runner is left alone.
 */
function testEvidence(check: CheckConfig, result: CheckResult): Finding[] {
  const { tests } = result;
  if (!tests || result.status !== "PASS") return [];
  const severity = check.required ? "incomplete" : "warning";
  if (tests.failed > 0) {
    return [
      {
        ruleId: "check.hidden-failures",
        severity,
        message: `Check "${check.id}" exited 0, but its ${tests.runner} output reports ${tests.failed} failed. A pipe or wrapper may be hiding the exit code.`,
      },
    ];
  }
  if (tests.passed > 0 || check.allowNoTests) return [];
  return [
    {
      ruleId: "check.no-tests-ran",
      severity,
      message: `Check "${check.id}" exited 0, but ${tests.runner} ran no tests${tests.skipped > 0 ? ` (${tests.skipped} skipped or filtered out)` : ""}. Check the test path or filter, or set allowNoTests: true.`,
    },
  ];
}

export async function runChecks(options: ScheduleOptions): Promise<ScheduledCheck[]> {
  const root = realpathSync(options.root);
  const { verification } = options.config;
  const deadline = Date.now() + verification.maxRunSeconds * 1000;
  const scratch = options.execute ? mkdtempSync(join(tmpdir(), "checkdocket-")) : null;
  const home = homedir();
  const clean = (s: string) => {
    // Longest path first: the scratch and repository paths may sit inside HOME.
    let text = s.replaceAll(root, ".");
    if (scratch) text = text.replaceAll(scratch, "<tmp>");
    if (home.length > 1) text = text.replaceAll(home, "~");
    // Terminal escapes and other control bytes do not belong in a receipt.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f]/g, "");
  };

  const one = async (check: CheckConfig): Promise<ScheduledCheck> => {
    const result: CheckResult = {
      id: check.id,
      name: check.name,
      required: check.required,
      status: "SKIPPED",
      executable: clean(redact(check.executable)),
      args: check.args.map((a) => clean(redact(a))),
      workingDirectory: clean(redact(check.workingDirectory)),
      startedAt: null,
      durationMs: 0,
      exitCode: null,
      signal: null,
      stdout: null,
      stderr: null,
      reason: null,
      logFiles: [],
    };
    const stop = (status: CheckStatus, reason: string) => ({
      result: { ...result, status, reason },
      logs: [],
      findings: [],
    });

    if (options.skip.has(check.id)) return stop("SKIPPED", "skipped on request (--skip)");
    if (!options.execute || !scratch) return stop("SKIPPED", "execution not requested (no --execute)");
    if (options.signal?.aborted) return stop("SKIPPED", "run was interrupted");
    const remaining = deadline - Date.now();
    if (remaining <= 0) return stop("SKIPPED", "run time budget (maxRunSeconds) exhausted");

    const cwd = resolveWorkingDirectory(root, check.workingDirectory);
    if ("status" in cwd) return stop(cwd.status, cwd.reason);

    // A fresh pycache prefix stops Python from reusing stale bytecode left in the tree.
    const env: NodeJS.ProcessEnv = { HOME: scratch, TMPDIR: scratch, PYTHONPYCACHEPREFIX: join(scratch, "pycache") };
    for (const key of [...ENV_ALLOWLIST, ...check.passEnv]) {
      if (process.env[key] !== undefined) env[key] = process.env[key];
    }
    env.PATH = (env.PATH ?? "")
      .split(delimiter)
      .filter((d) => isAbsolute(d))
      .join(delimiter);
    const exe = resolveExecutable(root, cwd.path, check.executable, env.PATH);
    if ("status" in exe) return stop(exe.status, exe.reason);

    // Values shorter than 6 characters are deliberately not redacted: they would match ordinary
    // output everywhere. This is a documented limitation (README, docs/threat-model.md).
    const secrets = check.passEnv
      .filter((k) => !["PATH", "HOME", "TMPDIR"].includes(k))
      .map((k) => process.env[k] ?? "")
      .filter((v) => v.length >= 6);
    const timeoutMs = Math.min(check.timeoutSeconds * 1000, remaining);
    result.startedAt = new Date().toISOString();
    const run = await execute({
      executable: exe.path,
      args: check.args,
      cwd: cwd.path,
      env,
      timeoutMs,
      maxOutputBytes: verification.maxOutputBytes,
      retainFullLogs: verification.retainFullLogs,
      secrets,
      secretKeys: check.passEnv,
      clean,
      signal: options.signal,
    });

    Object.assign(result, {
      durationMs: run.durationMs,
      exitCode: run.exitCode,
      signal: run.signal,
      stdout: run.stdout,
      stderr: run.stderr,
    });
    if (run.spawnError) {
      result.status = "ERROR";
      result.reason = clean(`could not start: ${run.spawnError}`);
    } else if (run.timedOut) {
      result.status = "TIMEOUT";
      result.reason = `exceeded ${Math.round(timeoutMs / 1000)}s time limit`;
    } else if (run.interrupted) {
      result.status = "ERROR";
      result.reason = "run was interrupted";
    } else if (run.exitCode === 0) {
      result.status = "PASS";
    } else {
      result.status = "FAIL";
      // Under the supervisor a signalled command exits as 128+N; decode it so
      // the receipt keeps a useful signal field. R2-1 caveat: the supervisor's
      // single exit-code channel cannot distinguish a command that was
      // signalled from one that voluntarily exited with 128+N (e.g. exit 137),
      // exactly the ambiguity shells have with their own exit statuses. In
      // unsupervised mode Node reports the signal directly, so the two cases
      // are distinguishable there. Documented in docs/receipt-format.md.
      const decoded =
        run.supervised && run.signal === null && run.exitCode !== null && run.exitCode >= 128 && run.exitCode <= 160
          ? (SIGNAL_NAMES[run.exitCode - 128] ?? `signal ${run.exitCode - 128}`)
          : null;
      result.signal = run.signal ?? decoded;
      result.reason = result.signal ? `terminated by ${result.signal}` : `exit code ${run.exitCode}`;
    }
    const logs: ScheduledCheck["logs"] = [];
    if (run.fullStdout !== null) logs.push({ stream: "stdout", text: run.fullStdout });
    if (run.fullStderr !== null) logs.push({ stream: "stderr", text: run.fullStderr });
    // F-02: the supervisor died by a signal, so its sweep/backstop never ran.
    // Record it; cleanup cannot be claimed. The verifier-side tracker still ran.
    const findings: Finding[] = [];
    if (run.supervisorKilled) {
      findings.push({
        ruleId: "run.supervisor-killed",
        severity: "incomplete",
        message: `The process supervisor was terminated abnormally (${run.signal ?? "unknown signal"}); its descendant sweep and backstop timeout never ran, so cleanup of detached descendants cannot be established. Verifier-side tracking killed recorded descendants only. A check can defeat the supervisor by killing it (it knows its own parent pid); this is inside the documented no-sandbox boundary.`,
      });
    }
    const tests = countTests(result.stdout, result.stderr);
    if (tests) result.tests = tests;
    findings.push(...testEvidence(check, result));
    return { result, logs, findings };
  };

  try {
    const results: ScheduledCheck[] = [];
    for (const [i, check] of verification.checks.entries()) {
      options.onCheckStart?.(check, i, verification.checks.length);
      results.push(await one(check));
    }
    return results;
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
