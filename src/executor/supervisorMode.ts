import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateExecutable } from "../utils/execFormat.js";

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

/** Path of the supervisor binary shipped/built next to this module, if runnable. */
function packagedSupervisorPath(): string | null {
  const path = fileURLToPath(new URL("../../supervisor/cd-supervisor", import.meta.url));
  try {
    accessSync(path, constants.X_OK);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

/**
 * Where a host-built supervisor is cached (R5-1 distribution). The npm tarball
 * ships no prebuilt binary — it is architecture-specific — so the first run on
 * a host compiles one from the packaged source and caches it here. Override
 * with CHECKDOCKET_CACHE_DIR (tests point it at a temporary directory).
 */
function cacheDir(): string {
  const override = process.env.CHECKDOCKET_CACHE_DIR;
  if (override !== undefined && override.length > 0) return override;
  let home: string;
  try {
    home = homedir();
  } catch {
    home = "";
  }
  return join(home.length > 0 ? home : tmpdir(), ".cache", "checkdocket");
}

/** The supervisor C source shipped with the package, if present. */
function supervisorSourcePath(): string | null {
  const path = fileURLToPath(new URL("../../../src/executor/supervisor.c", import.meta.url));
  try {
    statSync(path);
    return path;
  } catch {
    return null;
  }
}

function cachedSupervisorPath(source: string): string {
  const hash = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 16);
  return join(cacheDir(), `cd-supervisor-${hash}`, "cd-supervisor");
}

/**
 * Compile the supervisor for THIS host into the cache (R5-1). Never throws;
 * reports why it could not. Compiles to a unique temporary name and renames,
 * so concurrent verifications cannot observe a half-written binary.
 */
function tryCompile(source: string, dest: string): { ok: boolean; detail: string } {
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now().toString(36)}.tmp`;
  let sawCompiler = false;
  for (const compiler of ["cc", "gcc", "clang"]) {
    const build = spawnSync(compiler, ["-O2", "-Wall", "-o", tmp, source], { encoding: "utf8", timeout: 120_000 });
    if (build.error) continue; // compiler not present
    sawCompiler = true;
    if (build.status === 0 && existsSync(tmp)) {
      try {
        renameSync(tmp, dest);
        return { ok: true, detail: compiler };
      } catch (error) {
        rmSync(tmp, { force: true });
        return { ok: false, detail: `compiled but could not install into the cache: ${(error as Error).message}` };
      }
    }
    // A compiler that ran but failed: the source may still build with another
    // toolchain; keep trying, but remember that we had one.
  }
  rmSync(tmp, { force: true });
  return {
    ok: false,
    detail: sawCompiler
      ? "the C compiler failed to build the supervisor"
      : "no usable C compiler (tried cc, gcc, clang)",
  };
}

const probeFailed = (): CleanupDecision => ({
  mode: "process-group-only",
  path: null,
  reason:
    "runtime subreaper probe failed: the supervisor did not run the probe command, did not exit with its status, or an orphaned descendant survived, so sweep cleanup would not work",
});

/**
 * The supervisor must be a strictly validated ELF binary (R1-1): a shebang or
 * format-less "supervisor" would reintroduce interpreter indirection, and a
 * magic-only fake would slip past the kernel's ENOEXEC rejection into glibc's
 * shell fallback when we spawn it.
 */
function validateSupervisor(path: string): { ok: true } | { ok: false; reason: string } {
  const v = validateExecutable(path);
  if (v.ok && v.format === "elf") return { ok: true };
  if (v.format === "elf")
    return {
      ok: false,
      reason: `supervisor binary is not a valid ELF executable for this host (${v.reason ?? "invalid header"}); refusing the implicit /bin/sh fallback`,
    };
  return {
    ok: false,
    reason: "supervisor binary is not an ELF executable; refusing the implicit /bin/sh fallback",
  };
}

/**
 * Runtime capability probe (F-05, hardened for R4-1): a compiled supervisor is
 * not automatically a *functioning* subreaper — prctl can fail or be faked by
 * a sandboxed runtime, and a binary can simply not run the command at all.
 *
 * The probe command does three things that a fake must satisfy simultaneously:
 *  1. orphans a uniquely-named marker process (tests reparenting + sweep),
 *  2. creates a filesystem side effect (RAN) proving it actually executed,
 *  3. exits with the distinctive status 42, which the supervisor must propagate.
 *
 * A pass-through fake (execs the command but no subreaper) leaves the marker
 * alive; a do-nothing fake returns the wrong status or leaves no RAN; a
 * prctl-blocked supervisor leaves the marker alive. If the probe fails we must
 * not claim subreaper cleanup.
 *
 * This probe confirms BEHAVIOR, not the binary's origin: anything that can
 * write the supervisor path can imitate all three observations. It establishes
 * that subreaper reparenting works on this host for this binary; it is not a
 * trust or authenticity check against a same-user attacker (who can equally
 * replace the verifier or the CLI). See docs/trust-boundary.md.
 */
export function probeSubreaper(path: string): boolean {
  // The marker is a *script path* passed as an argument to sh, never executed
  // from disk directly: hosts with noexec /tmp must still probe correctly.
  const dir = join(tmpdir(), `cdprobe${Date.now().toString(36)}${process.pid.toString(36)}`);
  mkdirSync(dir);
  const script = join(dir, "marker.sh");
  const ran = join(dir, "RAN");
  try {
    writeFileSync(script, "sleep 3\n");
    const command = `/bin/sh ${JSON.stringify(script)} & touch ${JSON.stringify(ran)}; exit 42`;
    const result = spawnSync(path, ["--timeout-ms", "2000", "--", "/bin/sh", "-c", command], {
      stdio: "ignore",
      timeout: 15_000,
    });
    // (3) the command's distinctive status must come back...
    if (result.error || result.status !== 42) return false;
    // (2) ...and the command must really have run (a do-nothing fake cannot
    // produce the side effect even if it hard-codes the status).
    if (!existsSync(ran)) return false;
    // (1) The supervisor exits only after its sweep, so anything still carrying
    // the marker was never reparented to it. (If the marker's own child
    // `sleep 3` survives the kill, it ends by itself within 3 seconds.)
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

  // 1. A packaged/built binary next to the module wins (repository dev flow,
  //    `npm run build`). If it is present but invalid, that is a loud failure:
  //    we do not silently substitute another binary.
  const packaged = packagedSupervisorPath();
  if (packaged) {
    const v = validateSupervisor(packaged);
    if (!v.ok) return { mode: "process-group-only", path: null, reason: v.reason };
    if (!probeSubreaper(packaged)) return probeFailed();
    return { mode: "subreaper-supervisor", path: packaged, reason: null };
  }

  // 2. No packaged binary: use (or build) the host-specific cache (R5-1).
  const source = supervisorSourcePath();
  if (!source) {
    return {
      mode: "process-group-only",
      path: null,
      reason: "supervisor source not available; cannot build the subreaper supervisor on this host",
    };
  }
  const cachedPath = cachedSupervisorPath(source);
  let candidate: string | null = null;
  if (existsSync(cachedPath)) {
    const v = validateSupervisor(cachedPath);
    if (v.ok) candidate = cachedPath;
    else rmSync(cachedPath, { force: true }); // corrupt cache entry: rebuild below
  }
  if (candidate === null) {
    const built = tryCompile(source, cachedPath);
    if (!built.ok) {
      return {
        mode: "process-group-only",
        path: null,
        reason: `supervisor not built: ${built.detail}`,
      };
    }
    candidate = cachedPath;
  }
  const v = validateSupervisor(candidate);
  if (!v.ok) return { mode: "process-group-only", path: null, reason: v.reason };
  if (!probeSubreaper(candidate)) return probeFailed();
  return { mode: "subreaper-supervisor", path: candidate, reason: null };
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
