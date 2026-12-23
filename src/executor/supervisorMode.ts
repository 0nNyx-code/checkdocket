import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { executableFormat } from "../utils/execFormat.js";

export const CLEANUP_MODES = ["subreaper-supervisor", "process-group-only"] as const;
export type CleanupMode = (typeof CLEANUP_MODES)[number];

export interface CleanupDecision {
  mode: CleanupMode;
  /** Supervisor binary to spawn; null means run the command directly. */
  path: string | null;
  /** Why the supervisor is not used, for the receipt's limitation line. */
  reason: string | null;
}

let cached: CleanupDecision | null = null;

/** Path of the compiled supervisor binary if it exists and is runnable. */
function supervisorBinaryPath(): string | null {
  const path = fileURLToPath(new URL("../../supervisor/cd-supervisor", import.meta.url));
  try {
    accessSync(path, constants.X_OK);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/**
 * Runtime capability probe (F-05): a compiled supervisor is not automatically a
 * *functioning* subreaper — prctl can fail or be faked by a sandboxed runtime.
 *
 * We spawn the supervisor with a command that orphans a uniquely-named symlink
 * to `sleep`. If child-subreaper reparenting truly works, the supervisor's
 * sweep kills the orphan before it exits and the marker is gone. If the marker
 * is still alive afterwards, reparenting did not happen, the sweep would find
 * nothing, and we must not claim subreaper cleanup. The marker process is ours
 * (unique name, created by this probe); it is killed here if found.
 */
export function probeSubreaper(path: string): boolean {
  // The marker is a *script path* passed as an argument to sh, never executed
  // from disk directly: hosts with noexec /tmp must still probe correctly.
  const dir = join(tmpdir(), `cdprobe${Date.now().toString(36)}${process.pid.toString(36)}`);
  mkdirSync(dir);
  const script = join(dir, "marker.sh");
  try {
    writeFileSync(script, "sleep 3\n");
    const result = spawnSync(
      path,
      ["--timeout-ms", "2000", "--", "/bin/sh", "-c", `/bin/sh ${JSON.stringify(script)} & exit 0`],
      { stdio: "ignore", timeout: 15_000 },
    );
    if (result.error || result.status !== 0) return false;
    // The supervisor exits only after its sweep, so anything still carrying the
    // marker was never reparented to it. (If the marker's own child `sleep 3`
    // survives the kill, it ends by itself within 3 seconds.)
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      try {
        if (readFileSync(`/proc/${name}/cmdline`, "latin1").includes(script)) {
          try {
            process.kill(Number(name), "SIGKILL");
          } catch {
            // Already gone.
          }
          return false;
        }
      } catch {
        // Vanished between readdir and read.
      }
    }
    return true;
  } catch {
    return false;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort.
    }
  }
}

function computeCleanup(): CleanupDecision {
  if (process.platform !== "linux") {
    return { mode: "process-group-only", path: null, reason: "non-Linux platform" };
  }
  if (process.env.CHECKDOCKET_NO_SUPERVISOR === "1") {
    return { mode: "process-group-only", path: null, reason: "CHECKDOCKET_NO_SUPERVISOR=1" };
  }
  const path = supervisorBinaryPath();
  if (!path) {
    return {
      mode: "process-group-only",
      path: null,
      reason: "supervisor binary not built (needs Linux and a C compiler)",
    };
  }
  // F-01: never spawn a file whose format the kernel would reject with ENOEXEC —
  // glibc's execvp would silently run its contents through /bin/sh.
  if (executableFormat(path) !== "elf") {
    return {
      mode: "process-group-only",
      path: null,
      reason: "supervisor binary is not an ELF executable; refusing the implicit /bin/sh fallback",
    };
  }
  // F-05: verify the subreaper actually works at runtime on this host.
  if (!probeSubreaper(path)) {
    return {
      mode: "process-group-only",
      path: null,
      reason: "runtime subreaper probe failed: an orphaned descendant survived, so sweep cleanup would not work",
    };
  }
  return { mode: "subreaper-supervisor", path, reason: null };
}

/**
 * The single source of truth for cleanup mode. Cached per process so the
 * spawn decision (run.ts) and the receipt (verify.ts) can never disagree.
 */
export function resolveCleanup(): CleanupDecision {
  cached ??= computeCleanup();
  return cached;
}

/** Test hook: drop the cache so env changes take effect. */
export function resetCleanupCache(): void {
  cached = null;
}

/** @deprecated use resolveCleanup(); kept for direct-format checks in tests. */
export function supervisorPath(): string | null {
  return resolveCleanup().path;
}
