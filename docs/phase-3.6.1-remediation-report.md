# CheckDocket Phase 3.6.1 — Cache Security Remediation Report

- **Date:** 2026-12-24 (UTC)
- **Branch:** `phase-3-remediation` (local commits only — no merge, push, publication, or package registration)
- **Baseline:** `cb65610f7f7502d9060893b7e2782457b6db8fd0` (the commit the independent Phase 3.6 review covered)
- **Implementation commit:** `9a4dbeaf5b07a50f8f241ab5e6c3c370330fd82b` — "Phase 3.6.1: cache security remediation (F-36-01, F-36-02, F-36-03)"
- **Independent review addressed:** `/workspace/proj/checkdocket-phase-3.6-final-review.md` (owner-commissioned; three Medium findings, all in the on-demand supervisor cache tier)
- **Authorization:** owner approved implementation and local commits only.

## 1. Executive summary

All three Medium findings of the Phase 3.6 independent review (F-36-01, F-36-02, F-36-03) are
fixed, each with a permanent regression test that preserves the original reviewer reproduction.
The cache tier of `src/executor/supervisorMode.ts` was restructured so that **every** filesystem
operation is guarded and reported as an honest reason, cache locations and entries are validated
for type, ownership and permissions before anything is executed, compiled binaries get explicit
umask-independent permissions, and the tier performs **no recursive deletion**. Two Informational
review items were also fixed (F-36-04 stale tmp sweep, F-36-09 errno masking) and the stale
documentation items (F-36-07, F-36-08) were corrected. The full suite grew from 105 to **119
tests** and passes on clean clones under Node 22.24.0, 24.24.0 and 26.15.1 (npm 10.9.9, 11.21.3,
12.2.2); the npm tarball was re-packed, installed into fresh prefixes on all three npm versions
(with and without lifecycle scripts) and exercised end-to-end; the 15-scenario adversarial probe,
lint, typecheck and secret scan are green. Nothing was published, pushed, registered, or merged.
No security certification is claimed.

## 2. Original findings (from the Phase 3.6 review)

| # | Severity | Finding | Observed at `cb65610` |
| --- | --- | --- | --- |
| F-36-01 | Medium | Unwritable cache directory aborted verification | `Internal error: EACCES: permission denied, mkdir …` → exit 5, **no receipt**, (scratch leak — see attribution correction in §11) |
| F-36-02 | Medium | Directory at the binary cache-entry path crashed the run | `Internal error: Path is a directory: rm returned EISDIR …` → exit 5, **no receipt** |
| F-36-03 | Medium | Unsafe cache permissions silently accepted | `0777` cache entry accepted and used as-is; on a `umask 000` host the compiled cache binary itself was `0777` (world-writable) |
| F-36-04 | Informational | Interrupted compilation left `*.tmp` litter | partial tmp files remained after a killed build (never executed) |
| F-36-05 | Informational | Cache identity covers source only (build flags not hashed) | left as documented residual (theoretical; probe-gated) |
| F-36-06 | Informational | Probe-failure reason conflated spawn errors with behavior failures | partially addressed (see §11) |
| F-36-07 | Informational | Doc staleness (handoff/threat-model "format-checked…can never"; implementation-status "52 tests") | fixed in this phase |
| F-36-08 | Informational | Relative `CHECKDOCKET_CACHE_DIR` is cwd-relative | documented (behavior unchanged) |
| F-36-09 | Informational | `format_ok()` overwrote the kernel errno with `EACCES` | fixed in this phase |

## 3. Root causes

- **F-36-01:** `tryCompile()`'s docstring claimed "never throws", but `mkdirSync(dirname(dest))`
  (and `renameSync`/`rmSync`/`readFileSync` paths) sat outside any try/catch; neither
  `computeCleanup`/`resolveCleanup` nor `verify()`/`main()` guarded the call, so a single
  filesystem error propagated out of the Promise executor, aborted `runChecks`, and reached
  `main()`'s catch → exit 5 with no receipt. The "honest degradation" design principle was
  implemented for compilers and probes but not for cache filesystem failures.
- **F-36-02:** `rmSync(cachedPath, { force: true })` was used to discard a corrupt entry, but
  `force` only suppresses `ENOENT` — a **directory** at that path makes `rmSync` throw `EISDIR`,
  uncaught, with the same run-aborting consequence. The entry-type was never inspected before
  removal.
- **F-36-03:** no permission or ownership check existed anywhere in the tier: the compiled binary
  inherited the compiler's output mode (umask-dependent — `umask 000` ⇒ `0777`), and pre-existing
  entries were accepted after content validation alone, so a world-writable (foreign-planted)
  supervisor passed validation + probe and was executed.
- **F-36-04:** interrupted builds left the in-flight `*.tmp` (created by the compiler) behind;
  nothing ever swept them.
- **F-36-09:** `format_ok()` set `errno = EACCES` unconditionally on `pread` failure, discarding
  the kernel's actual errno (`EISDIR`, `EIO`, …).

## 4. Code changes

All in commit `9a4dbea` (plus this report and docs in the follow-up commit):

- **`src/executor/supervisorMode.ts`** (restructured cache tier, +378/−57):
  - `tryCompile()` — every filesystem operation guarded; returns `{ok, detail}` reasons instead
    of throwing; compiles to a unique `*.tmp`, `chmod 0755`s it explicitly (umask-independent),
    then atomic `rename`; sweeps stale `*.tmp` after a successful install.
  - `ensureCacheRoot()` — creates the cache root `0700` when missing; resolves through symlinks
    (`statSync` on the effective target); validates type/ownership/mode; **refuses unsafe
    operator-owned locations without modifying them**; reports failures as reasons.
  - `prepareCacheEntry()` — `lstat`-based entry inspection: empty directory → non-recursive
    `rmdir` + rebuild; non-empty directory → refused, left untouched (no recursive deletion);
    symlink → unlinked (target preserved) + rebuild; FIFO/socket/device → unlinked + rebuild;
    regular file → removed only when invalid or unsafe, then rebuild; valid + safe → reuse.
  - `unsafePerms()` — ownership (uid, where `getuid` exists), group/other-write bits, and (for
    entries) owner-execute-bit checks; reasons name the concrete problem.
  - Post-install defense in depth: the effective entry is re-validated (type/ownership/mode) after
    install and immediately before the probe/execution.
  - `describeFsError()` — keeps errno + operation, redacts absolute verifier paths (cache root,
    home) from receipt-facing reasons.
  - `resolveCleanup()` — outer catch: ANY unexpected failure degrades to an honest
    `process-group-only` receipt (`cleanup mode resolution failed: …`) instead of aborting the
    run. This is the structural guarantee that a cache failure can never destroy a verification
    run's receipt.
- **`src/executor/supervisor.c`** (F-36-09): `format_ok()` preserves the kernel errno on read
  failure (`EACCES` only when none was set).
- **`tests/integration/cache-security.test.ts`** — new, 14 regression tests (§7).

## 5. Cache security design

The tier now enforces, in order, before any supervisor is executed:

1. **Platform gate** — non-Linux ⇒ `process-group-only` (the cache tier is POSIX-only by design;
   no Windows permission claims are made anywhere).
2. **Cache root** — real directory, owned by the current user, not group/other-writable; created
   `0700` by checkdocket when missing; symlinked overrides resolve to and validate the effective
   target; unsafe operator-owned locations are refused, never silently `chmod`ed.
3. **Entry object type** (`lstat`) — directories are never recursively deleted (empty ⇒ `rmdir` +
   rebuild; non-empty ⇒ honest refusal); symlinks are treated as redirected caches (link removed,
   target preserved, real binary rebuilt); exotic objects unlinked.
4. **Entry permissions/ownership** — regular file, owner-executable, no group/other write, owned
   by the running user; unsafe entries are replaced by a fresh build (or refused).
5. **Content** — strict ELF validation (class/version/`e_type`/`e_machine` vs. host).
6. **Explicit modes** — checkdocket-created directories `0700`; compiled binaries `chmod 0755`
   before the atomic `rename` (umask-independent: a `umask 000` host still yields `0755`).
7. **Atomicity** — unique tmp name per build; `rename` only on compiler success; concurrent
   first-use builds and interrupted compilations cannot install or execute a partial binary.
8. **Post-install re-validation** — type/ownership/mode re-checked after install, before probe.
9. **Behavior probe** — unchanged (orphan marker + side-effect file + status 42): confirms the
   binary *works*, not where it came from.
10. **Honest failure** — every failure mode returns a `process-group-only` decision with a
    concrete, path-redacted reason; `resolveCleanup()`'s outer catch guarantees a receipt even if
    an unanticipated error escapes the tier.

**Scope honesty:** these are POSIX checks protecting against *other local users* and
*misconfiguration*. They are **not** protection against an attacker with unrestricted access as
the same user (who can rewrite the cache, the CLI, or the verifier — the documented no-sandbox
boundary), and the probe remains a behavior check, not an authenticity check. The cache key is
the SHA-256 of the packaged `supervisor.c` (source identity; build flags are not part of the key —
F-36-05 remains a documented residual).

## 6. Before/after reproductions

Old behavior re-demonstrated at `cb65610` (disposable clone), new behavior from the fixed build
(suite tests + manual runs; receipts quoted verbatim):

| Scenario | Old (`cb65610`) | New (`9a4dbea`) |
| --- | --- | --- |
| Read-only cache dir (`chmod 555`) | exit 5, `Internal error: EACCES: … mkdir …`, **no receipt** | exit 0, check PASS, receipt written, `process-group-only`, limitation: `supervisor not built: cache filesystem error: EACCES: permission denied, mkdir '<cache-home>/cd-supervisor-…'` (path redacted); scratch cleaned |
| Missing parents (`a/b/c`) | n/a (would create) | created owner-private (`0700`), build succeeds, `subreaper-supervisor` |
| Non-creatable path (parent is a file) | crash | receipt + `process-group-only` with `ENOTDIR` reason |
| Empty dir at binary path | crash (EISDIR) | non-recursive `rmdir` + rebuild → `subreaper-supervisor`, entry `0755` |
| Non-empty dir at binary path | crash (EISDIR) | refused, directory + contents left untouched, receipt + honest reason (`never recursively deletes`) |
| Symlinked entry | accepted (followed) | link removed (target preserved), real binary rebuilt, `subreaper-supervisor` |
| Corrupt entry (garbage / ELF-magic garbage) | rebuilt | rebuilt (unchanged behavior, now tested) |
| Valid cached executable | reused | reused (mtime unchanged) |
| `0777` entry | **accepted, used as-is (mode stays 777)** | rejected → rebuilt → entry `0755`, `subreaper-supervisor` |
| `0666` entry | probe EACCES → fallback (misleading reason) | rejected pre-probe (no owner-exec bit) → rebuilt `0755`, `subreaper-supervisor` |
| Group-writable cache dir (`0775`) | accepted | refused (`cache directory is unsafe (mode 775 is group/other-writable)`), directory **not** modified, receipt + fallback |
| `umask 000` host | binary `0777` | binary `0755` (explicit chmod) |
| Six concurrent first-use builds | (worked; untested for modes) | all 6 PASS `subreaper-supervisor`, one valid `0755` entry, no tmp litter |
| Missing compiler | honest fallback | honest fallback (unchanged) |
| Interrupted compilation | no partial install; tmp litter left | no partial install; stale tmp swept after next successful build |

## 7. Regression tests added

`tests/integration/cache-security.test.ts` — 14 tests, each preserving an original reviewer
reproduction (old-behavior demonstrations in §6; the suite demonstrates the new behavior):

1. F-36-01 read-only cache dir: no exit 5, receipt written, check PASS, `process-group-only`,
   errno preserved, absolute path redacted, **no scratch leak**.
2. F-36-01 missing parents created `0700` + non-creatable path degrades honestly.
3. F-36-02 empty dir at entry path → safe rebuild (`0755`).
4. F-36-02 non-empty dir at entry path → refused, content survives, nothing installed over it.
5. F-36-02 symlinked entry replaced (target preserved) + corrupt entries rebuild.
6. F-36-02 valid entry reused without rebuild.
7. F-36-03 `0777` entry rejected → rebuilt `0755`.
8. F-36-03 `0666` entry never executed as-is → rebuilt `0755`.
9. F-36-03 group-writable cache dir refused without being modified.
10. F-36-03 `umask 000` → `0755` binary.
11. Lifecycle: six concurrent first-use builds → valid `0755` cache, no litter.
12. Lifecycle: missing compiler → honest fallback.
13. Lifecycle: interrupted compilation → no partial binary installed/executed; clean rebuild.
14. Lifecycle: stale `*.tmp` swept; unrelated cache content untouched.

No real credentials are used anywhere in the tests (fake env values only, as before).

## 8. Node compatibility results

Clean clones at `9a4dbea` (fetched inside the clones; original repo untouched), sequential runs:

| Node | npm | Result |
| --- | --- | --- |
| 22.24.0 | 10.9.9 | **119/119** pass, 0 fail, 0 skip |
| 24.24.0 | 11.21.3 | **119/119** |
| 26.15.1 | 12.2.2 | **119/119** |

Lint (`biome ci .`): clean (pre-existing info-level diagnostic only). Typecheck (`tsc
--noEmit`): clean. Secret scan (committed files): no secret-shaped strings outside tests/docs.
15-scenario adversarial probe: all match the documented baseline. Process/zombie/scratch scans
after all runs: no checkdocket-attributable processes, zombies, or scratch dirs (§14).

## 9. npm compatibility results

`npm pack` (scripts enabled) from `9a4dbea` → `checkdocket-0.2.0.tgz`, **63 files, 107.1 kB**
(growth vs. 100.8 kB at `cb65610` is the expanded `supervisorMode.ts` in `src/`). Fresh-prefix
installs + real `verify --execute` (disposable repo):

| npm | install | `--version` | verify |
| --- | --- | --- | --- |
| 10.9.11 | ✓ | 0.2.0 | PASS, `subreaper-supervisor` (on-demand build) |
| 11.21.3 | ✓ | 0.2.0 | PASS, `subreaper-supervisor` |
| 12.2.2 | ✓ | 0.2.0 | PASS, `subreaper-supervisor` |

`--ignore-scripts` install: works, bin runs (`--version` 0.2.0). Consumers need Node ≥22 + Git
only — no TypeScript, no `tsconfig.json`; the native supervisor builds on the host from the
packaged source or degrades honestly. `npm pack --dry-run` was not used as evidence.

## 10. Concurrent cache tests

Six simultaneous first-use runs against one empty cache (test 11 + the Phase 3.6 T9 precedent):
all six exit 0, all receipts `subreaper-supervisor`, exactly one valid `0755` entry, zero `*.tmp`
litter. The unique-tmp + atomic-`rename` design means concurrent builders cannot observe or
install a partial binary; the post-install re-validation covers the (same-user) race where an
entry is touched after install. Interrupted-compilation test 13 confirms a killed verifier never
installs a partial binary and the next run rebuilds cleanly.

## 11. Security findings remaining

- **F-36-05 (Informational, open):** cache identity covers the supervisor source only; build
  flags (`-O2 -Wall`, compiler choice) are not part of the key. Theoretical (requires a code
  edit); probe-gated. Documented in trust-boundary.md.
- **F-36-06 (Informational, partially addressed):** the probe-failure reason still uses generic
  wording for genuine behavioral failures; the common spawn-error trigger (non-executable entry)
  is now rejected before the probe, so the misleading case is largely eliminated. The probe API
  was kept stable for existing tests.
- **Attribution correction (not a code finding):** the Phase 3.6 review attributed two scratch
  leaks to the F-36-01/F-36-02 crash paths. Re-reproduction at `cb65610` shows crashes do **not**
  leak scratch (`runChecks`' `finally` cleans up even when the exception propagates); the
  observed leaks came from uncatchable verifier death (SIGKILL / interrupted builds) — the
  already-documented limitation. Recorded here for honesty; no code change needed.
- **Unchanged, previously documented:** same-user hostile code can defeat cleanup (kills
  supervisor/verifier); uncatchable SIGKILL disables sweep/backstop; fallback-mode tracker
  sampling races; verifier-SIGKILL scratch leak; pattern-based redaction; unsigned receipts;
  git-ignored files invisible; F-06 pid-reuse accepted-by-analysis; supervised 128+N ambiguity;
  unsupervised TOCTOU residual; probe ≠ authenticity.
- **Not testable here (reported, not fabricated):** real disk-full (ENOSPC) in the cache tier —
  reasoned from code (rename failure caught → honest fallback; compiler ENOSPC → next compiler →
  honest fallback) but not exercised (no privileges to create a full filesystem); cross-user
  cache-attack execution (single-user container; the 0777/ownership checks are verified by mode,
  not by a two-user attack); ownership-mismatch e2e (requires root `chown` — the uid check is
  guarded and unit-covered by construction); real seccomp-blocked `prctl` (proxied by a
  prctl-less binary, as in 3.4); non-glibc/non-x64 platforms.

## 12. Platform limitations

- The supervisor/cleanup tier is **Linux-only by design** (`process.platform !== "linux"` ⇒
  `process-group-only`); macOS/Windows get fallback cleanup only. POSIX permission semantics
  (0700/0755, uid checks) apply to the Linux tier; **no Windows permission protections are
  claimed** — on non-POSIX platforms the tier is never reached.
- The cache permission model protects against other local users and misconfiguration on multi-user
  hosts; it is explicitly **not** protection against a same-user attacker (no-sandbox boundary).
- `CHECKDOCKET_CACHE_DIR` relative values resolve against the cwd; the docs now direct users to
  absolute paths outside the verified repository.
- The on-demand build requires a C compiler (`cc`/`gcc`/`clang`); without one the tool degrades
  honestly to `process-group-only` (tested).

## 13. Exact commit hashes

- Baseline (reviewed HEAD): `cb65610f7f7502d9060893b7e2782457b6db8fd0`
- Implementation + tests: `9a4dbeaf5b07a50f8f241ab5e6c3c370330fd82b`
- Documentation + this report: the follow-up commit on `phase-3-remediation` (hash recorded in
  the final state, §14)
- Original repository untouched at `cb65610` during review; all fix work committed on
  `phase-3-remediation` only. No merge, push, publication, or registration.

## 14. Final repository state

- Branch `phase-3-remediation`, HEAD = documentation/report commit (see `git log`), working tree
  clean.
- Suite: 119/119 (Node 22/24/26 clean clones); npm 10/11/12 tarball installs verified end-to-end;
  adversarial probe 15/15; lint/typecheck/secret-scan clean.
- No leftover processes, zombies, or scratch artifacts attributable to checkdocket after the final
  scans.
- **Independent-review caveat (Part 7):** the Claude Code CLI is not installed/authenticated in
  this environment, so no separate tool-based review was possible; the self-review (full diff
  inspection against the brief's checklist: unhandled FS exceptions, recursive deletion,
  permission races, cache trust, receipt accuracy, sensitive values, tmp leaks, platform
  regressions, scope, misleading claims) was performed by the implementing agent and is **not
  independent**. The owner may still commission an external review.
- This report grants no security certification. Merge/push/publication await explicit owner
  approval.
