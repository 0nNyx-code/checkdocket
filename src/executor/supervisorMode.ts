import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { Stats } from "node:fs";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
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

/**
 * Permission model for the on-demand supervisor cache (phase 3.6 review, F-36-03).
 * These are POSIX semantics, and the cache tier only runs on Linux (the platform
 * gate returns process-group-only elsewhere), so no Windows claims are made. They
 * protect against other local users and accidental misconfiguration; they are NOT
 * protection against a same-user attacker, who can already rewrite the cache, the
 * CLI, or the verifier itself (documented no-sandbox boundary).
 */
const CACHE_DIR_MODE = 0o700; // directories we create: owner-private
const SUPERVISOR_BINARY_MODE = 0o755; // binaries we compile: owner rwx, others rx
const GROUP_OTHER_WRITE = 0o022; // reject any group/other write bit
const STALE_TMP_MAX_AGE_MS = 60 * 60 * 1000; // sweep cache *.tmp older than this

/**
 * True when a cache directory or entry is unsafe: group/other-writable, not
 * owner-executable (entries only), or owned by a different user (where uids
 * exist). Returns the human-readable problem, or null when safe.
 */
function unsafePerms(st: { mode: number; uid: number }, isEntry: boolean): string | null {
  const self = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (self !== undefined && st.uid !== self) return `owned by uid ${st.uid}, not the current user`;
  if ((st.mode & GROUP_OTHER_WRITE) !== 0) return `mode ${(st.mode & 0o7777).toString(8)} is group/other-writable`;
  if (isEntry && (st.mode & 0o100) === 0) return `mode ${(st.mode & 0o7777).toString(8)} lacks the owner execute bit`;
  return null;
}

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
 * with CHECKDOCKET_CACHE_DIR (tests point it at a temporary directory); a
 * relative value resolves against the process cwd — prefer absolute paths, and
 * keep the cache outside the repository being verified (a cache write inside it
 * trips subject.changed-during-run).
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
 * Filesystem error reason for receipts (F-36-01): keep the errno and the
 * operation, but redact absolute verifier paths so the receipt does not dump
 * the filesystem layout.
 */
function describeFsError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  let out = msg;
  const redact: string[] = [];
  try {
    redact.push(cacheDir());
  } catch {
    /* best effort */
  }
  try {
    redact.push(homedir());
  } catch {
    /* best effort */
  }
  for (const p of redact) {
    if (p && p.length > 1) out = out.split(p).join("<cache-home>");
  }
  // Node errno messages already carry the code ("EACCES: permission denied…");
  // only prefix when it is missing.
  return code && !out.startsWith(code) ? `${code}: ${out}` : out;
}

const fallback = (reason: string): CleanupDecision => ({
  mode: "process-group-only",
  path: null,
  reason,
});

/**
 * Best-effort removal of stale in-flight compile temporaries inside one cache
 * entry directory (phase 3.6 review F-36-04 / Part 3 property 7). Only files
 * matching our own tmp pattern and older than any legitimate build are touched;
 * every error is ignored; unrelated entries are never touched.
 */
function sweepStaleTmp(dir: string): void {
  try {
    const cutoff = Date.now() - STALE_TMP_MAX_AGE_MS;
    for (const name of readdirSync(dir)) {
      if (!/^cd-supervisor\..+\.tmp$/.test(name)) continue;
      try {
        const st = statSync(join(dir, name));
        if (st.isFile() && st.mtimeMs < cutoff) unlinkSync(join(dir, name));
      } catch {
        /* vanished or unreadable: best effort */
      }
    }
  } catch {
    /* best effort */
  }
}

/**
 * Compile the supervisor for THIS host into the cache (R5-1). Never throws:
 * every filesystem operation is guarded and reported (F-36-01). Compiles to a
 * unique temporary name, sets explicit permissions (do not depend on umask,
 * F-36-03), and renames atomically, so concurrent verifications cannot observe
 * a half-written binary and an interrupted compile can never install one.
 */
function tryCompile(source: string, dest: string): { ok: boolean; detail: string } {
  try {
    const dirExisted = existsSync(dirname(dest));
    mkdirSync(dirname(dest), { recursive: true });
    if (!dirExisted) {
      try {
        chmodSync(dirname(dest), CACHE_DIR_MODE); // directory we created: owner-private
      } catch {
        /* best effort: the entry checks below still enforce safety */
      }
    }
    const tmp = `${dest}.${process.pid}.${Date.now().toString(36)}.tmp`;
    let sawCompiler = false;
    for (const compiler of ["cc", "gcc", "clang"]) {
      const build = spawnSync(compiler, ["-O2", "-Wall", "-o", tmp, source], { encoding: "utf8", timeout: 120_000 });
      if (build.error) continue; // compiler not present
      sawCompiler = true;
      if (build.status === 0 && existsSync(tmp)) {
        try {
          chmodSync(tmp, SUPERVISOR_BINARY_MODE); // explicit, umask-independent (F-36-03)
          renameSync(tmp, dest); // atomic install; only on success
          sweepStaleTmp(dirname(dest));
          return { ok: true, detail: compiler };
        } catch (error) {
          try {
            rmSync(tmp, { force: true });
          } catch {
            /* best effort */
          }
          return { ok: false, detail: `compiled but could not install into the cache: ${describeFsError(error)}` };
        }
      }
    }
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* best effort */
    }
    return {
      ok: false,
      detail: sawCompiler
        ? "the C compiler failed to build the supervisor"
        : "no usable C compiler (tried cc, gcc, clang)",
    };
  } catch (error) {
    return { ok: false, detail: `cache filesystem error: ${describeFsError(error)}` };
  }
}

const probeFailed = (): CleanupDecision =>
  fallback(
    "runtime subreaper probe failed: the supervisor did not run the probe command, did not exit with its status, or an orphaned descendant survived, so sweep cleanup would not work",
  );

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
 * replace the verifier or the CLI). The cache permission checks (F-36-03)
 * defend the filesystem around the probe against other users and
 * misconfiguration; together, neither establishes binary authenticity.
 * See docs/trust-boundary.md.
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

/**
 * Ensure the cache root exists and is a safe place to build into (F-36-03):
 * - create it owner-private (0700) when missing;
 * - resolve through symlinks and validate the EFFECTIVE target's type,
 *   ownership and permissions (statSync follows symlinks);
 * - reject group/other-writable or foreign-owned locations without modifying
 *   them (an operator-owned directory is never chmod'ed as a side effect);
 * - report any filesystem failure as a reason, never as an exception (F-36-01).
 */
function ensureCacheRoot(root: string): { ok: true } | { ok: false; reason: string } {
  let existed: boolean;
  try {
    existed = existsSync(root);
  } catch (error) {
    return { ok: false, reason: `supervisor cache directory unusable: ${describeFsError(error)}` };
  }
  if (!existed) {
    try {
      mkdirSync(root, { recursive: true });
      chmodSync(root, CACHE_DIR_MODE); // we created it: owner-private
    } catch (error) {
      return { ok: false, reason: `supervisor cache directory unusable: ${describeFsError(error)}` };
    }
  }
  try {
    const st = statSync(root); // follows symlinks: validates the effective target
    if (!st.isDirectory()) return { ok: false, reason: "supervisor cache path exists but is not a directory" };
    const bad = unsafePerms(st, false);
    if (bad)
      return {
        ok: false,
        reason: `supervisor cache directory is unsafe (${bad}); fix it (owner: chmod 700, chown) or choose another CHECKDOCKET_CACHE_DIR`,
      };
  } catch (error) {
    return { ok: false, reason: `supervisor cache directory unusable: ${describeFsError(error)}` };
  }
  return { ok: true };
}

/** lstat without throwing; distinguishes "absent" (ENOENT) from other errors. */
function lstatEntry(p: string): { ok: true; st: Stats } | { ok: false; missing: boolean; error: unknown } {
  try {
    return { ok: true, st: lstatSync(p) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return { ok: false, missing: code === "ENOENT", error };
  }
}

/**
 * Inspect the cache entry and decide: reuse, safely replace, or refuse.
 * Never deletes recursively (F-36-02): an empty directory is rmdir'ed (safe
 * rebuild), a non-empty directory is left untouched (honest fallback), a
 * symlink is unlinked (removes the link only; the target is preserved), and
 * regular files are removed only when invalid or unsafe (rebuild replaces
 * them). Never anything else — unrelated entries are untouched.
 */
function prepareCacheEntry(
  cachedPath: string,
): { kind: "reuse" } | { kind: "rebuild" } | { kind: "refuse"; reason: string } {
  const looked = lstatEntry(cachedPath);
  if (!looked.ok) {
    if (looked.missing) return { kind: "rebuild" }; // absent: build it
    return { kind: "refuse", reason: `supervisor cache entry unusable: ${describeFsError(looked.error)}` };
  }
  const lst = looked.st;
  try {
    if (lst.isDirectory()) {
      // F-36-02: unexpected directory. Non-recursive rmdir succeeds only when
      // empty; a non-empty directory is never deleted — we refuse and say so.
      try {
        rmdirSync(cachedPath);
        return { kind: "rebuild" };
      } catch (rmError) {
        const code = (rmError as NodeJS.ErrnoException | undefined)?.code;
        if (code === "ENOENT") return { kind: "rebuild" }; // vanished concurrently: fine
        return {
          kind: "refuse",
          reason:
            "supervisor cache entry path is a non-empty directory; it was left untouched (checkdocket never recursively deletes). Remove it or point CHECKDOCKET_CACHE_DIR elsewhere.",
        };
      }
    }
    if (lst.isSymbolicLink()) {
      // A cache entry must be a real file; a symlink means the cache was
      // redirected. Unlink removes the link only — never the target.
      try {
        unlinkSync(cachedPath);
      } catch (error) {
        return {
          kind: "refuse",
          reason: `supervisor cache entry is a symlink that could not be removed: ${describeFsError(error)}`,
        };
      }
      return { kind: "rebuild" };
    }
    if (!lst.isFile()) {
      // FIFO/socket/device at the entry path: unusable; unlink is safe for these.
      try {
        unlinkSync(cachedPath);
      } catch (error) {
        return {
          kind: "refuse",
          reason: `supervisor cache entry is an unexpected filesystem object: ${describeFsError(error)}`,
        };
      }
      return { kind: "rebuild" };
    }
    // Regular file: validate permissions before anything else can execute it.
    const bad = unsafePerms(lst, true);
    if (bad) {
      try {
        rmSync(cachedPath, { force: true }); // a regular file we may unlink; rebuild replaces it
      } catch {
        /* rebuild below will surface any install problem */
      }
      return { kind: "rebuild" };
    }
    const v = validateSupervisor(cachedPath);
    if (!v.ok) {
      try {
        rmSync(cachedPath, { force: true });
      } catch {
        /* rebuild below will surface any install problem */
      }
      return { kind: "rebuild" }; // corrupt/invalid entry: rebuild
    }
    return { kind: "reuse" };
  } catch (error) {
    return { kind: "refuse", reason: `supervisor cache entry unusable: ${describeFsError(error)}` };
  }
}

function computeCleanupUncached(): CleanupDecision {
  if (process.platform !== "linux") {
    return fallback("non-Linux platform");
  }
  if (process.env.CHECKDOCKET_NO_SUPERVISOR === "1") {
    return fallback("CHECKDOCKET_NO_SUPERVISOR=1");
  }

  // 1. A packaged/built binary next to the module wins (repository dev flow,
  //    `npm run build`). If it is present but invalid, that is a loud failure:
  //    we do not silently substitute another binary.
  const packaged = packagedSupervisorPath();
  if (packaged) {
    const v = validateSupervisor(packaged);
    if (!v.ok) return fallback(v.reason);
    if (!probeSubreaper(packaged)) return probeFailed();
    return { mode: "subreaper-supervisor", path: packaged, reason: null };
  }

  // 2. No packaged binary: use (or build) the host-specific cache (R5-1).
  const source = supervisorSourcePath();
  if (!source) {
    return fallback("supervisor source not available; cannot build the subreaper supervisor on this host");
  }
  let cachedPath: string;
  try {
    cachedPath = cachedSupervisorPath(source);
  } catch (error) {
    return fallback(`supervisor cache unusable: ${describeFsError(error)}`);
  }
  const root = ensureCacheRoot(dirname(dirname(cachedPath)));
  if (!root.ok) return fallback(root.reason);

  const prepared = prepareCacheEntry(cachedPath);
  if (prepared.kind === "refuse") return fallback(prepared.reason);
  let candidate: string | null = prepared.kind === "reuse" ? cachedPath : null;
  if (candidate === null) {
    const built = tryCompile(source, cachedPath);
    if (!built.ok) return fallback(`supervisor not built: ${built.detail}`);
    candidate = cachedPath;
  }
  const v = validateSupervisor(candidate);
  if (!v.ok) return fallback(v.reason);
  // Defense in depth: re-check the effective entry's type/ownership/permissions
  // after install, before anything executes it (F-36-03: never execute before
  // permission validation succeeds).
  try {
    const st = statSync(candidate);
    const bad = unsafePerms(st, true);
    if (bad || !st.isFile())
      return fallback(
        `supervisor cache entry has unsafe properties after install (${bad ?? "not a regular file"}); refusing to use it`,
      );
  } catch (error) {
    return fallback(`supervisor cache entry unusable after install: ${describeFsError(error)}`);
  }
  if (!probeSubreaper(candidate)) return probeFailed();
  return { mode: "subreaper-supervisor", path: candidate, reason: null };
}

/**
 * The single source of truth for cleanup mode. Cached per process so the
 * spawn decision (run.ts) and the receipt (verify.ts) can never disagree.
 *
 * F-36-01 defense in depth: the cache tier guards its own filesystem
 * operations, and this outer catch guarantees that ANY unexpected failure here
 * degrades to an honest process-group-only receipt instead of aborting the
 * verification run without one.
 */
export function resolveCleanup(): CleanupDecision {
  cached ??= (() => {
    try {
      return computeCleanupUncached();
    } catch (error) {
      return fallback(`cleanup mode resolution failed: ${describeFsError(error)}`);
    }
  })();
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
