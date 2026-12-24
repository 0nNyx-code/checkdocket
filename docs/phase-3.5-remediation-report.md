# CheckDocket Phase 3.5 — Distribution and Execution Hardening

- **Date:** 2026-12-24 (UTC)
- **Role:** implementation agent (owner-approved for Phase 3.5 implementation only)
- **Repository:** `/workspace/proj/checkdocket`, branch `phase-3-remediation`
- **Baseline:** `7bc4157` (the commit reviewed by the independent Phase 3.4 review)
- **Commits made in this phase:**
  - `90fb5f7` — Phase 3.5: R5-1 distribution repair, R1-1 fallback-free exec, R4-1 probe hardening, R1-2/R2-1/R3-1 (code + tests + package.json)
  - the commit immediately following `90fb5f7` on `phase-3-remediation` — docs + this report (+ a biome format pass over the new test file)
- **Source of truth for reproductions:** `/workspace/proj/checkdocket-phase-3.4-final-review.md` (independent review, findings R5-1, R1-1, R4-1, R1-2, R2-1, R3-1, D1)
- **Not done (per owner restrictions):** no merge, no push, no publication, no package registration, no security certification. All changes remain on `phase-3-remediation`.

## 0. Summary

| Finding (3.4 review) | Severity | Status after Phase 3.5 |
| --- | --- | --- |
| R5-1 npm tarball unusable for a clean consumer | High (distribution) | **Fixed** — tarball ships the compiled CLI; supervisor built on the host on first use; verified on npm 10/11/12 with and without a compiler |
| R1-1 ELF-magic-only files still shell-wrapped via execvp ENOEXEC fallback | Medium | **Fixed** — strict ELF validation before spawn (both paths); supervisor executes via `fexecve` on a validated descriptor (no `execvp` at all) |
| R4-1 runtime probe passed a do-nothing fake supervisor | Low | **Fixed** — probe requires a side effect, a distinctive propagated status (42), and no surviving marker; documented as behavior-confirmation, not origin-trust |
| R1-2 validation/execution TOCTOU | Low | **Fixed under supervision** (fd-validated `fexecve`); unsupervised residual documented and pinned by a test |
| R2-1 exit 128+N ambiguity in receipts | Informational | **Documented + pinned** (inherent to the single exit-code channel; unsupervised mode distinguishes the cases) |
| R3-1 CLI SIGQUIT unhandled; no interrupt-signal attribution | Informational | **Fixed** — SIGQUIT handled gracefully like INT/TERM/HUP; `run.interrupted` names the initiating signal |
| D1 doc inaccuracies | Low | **Fixed** — counts, contracts, and signal lists corrected; handoff links the review and this report |

Test suite: **78 → 105** (27 new regression tests; every pre-existing test preserved and green). Clean-clone runs: **105/105 on Node 22.24.0, 24.24.0 and 26.15.1**. Version bumped 0.1.0 → **0.2.0** (distribution-affecting change).

---

## 1. Task 1 — R5-1: npm distribution repair

### 1.1 Before (as found in the 3.4 review, re-confirmed)

`package.json` had `files: ["src","schemas","scripts","docs"]` and `bin: {"checkdocket": "dist/src/cli/main.js"}`. `npm pack` produced a 41-file tarball in which the **only** file from `dist/` was the force-included bin target `dist/src/cli/main.js`. A clean consumer install crashed:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../checkdocket/dist/src/commands/index.js'
    imported from .../checkdocket/dist/src/cli/main.js
```

and could not repair it: `tsconfig.json` was not in the package and `typescript` is a devDependency, so `npm run build` inside the installed package failed (`tsc: not found`). npm 11.21.3/12.2.2 additionally block dependency `prepare` scripts by default (`allowScripts` gating; approving the script did not help), and npm 12.2.2 refuses `git+…` dependency fetching by default (`EALLOWGIT`). The README's "npm install \<git-url\> would build on the consumer's host" was unverified and untestable without pushing.

### 1.2 After — package structure

`package.json` now:

```json
"version": "0.2.0",
"files": ["dist", "!dist/tests", "!dist/supervisor", "src", "schemas", "scripts", "docs"]
```

Tarball structure (measured, `checkdocket-0.2.0.tgz`, identical content from npm 10.9.11 / 11.21.3 / 12.2.2, with scripts enabled and with `--ignore-scripts`):

| | before (0.1.0) | after (0.2.0) |
| --- | --- | --- |
| total files | 41 | **63** (62 measured during verification + this report, which `docs/` ships) |
| packed size | 58.0 kB | 100.7 kB (90.2 kB without this report) |
| `dist/` runtime modules | only `dist/src/cli/main.js` (force-included bin target) | **all 22 compiled `dist/src/**/*.js` modules** |
| `dist/tests` | absent | absent (excluded via `!dist/tests`) |
| `dist/supervisor` (prebuilt binary) | absent | **absent by design** (`!dist/supervisor` — host-built, see 1.3) |
| `src/`, `schemas/`, `scripts/`, `docs/`, `package.json`, `README.md`, `LICENSE` | present | present |
| consumer needs TypeScript / tsconfig to run | implicitly yes (and could not) | **no** |
| consumer needs any lifecycle script | yes (and npm 11/12 block it) | **no** (registry deps `ajv` + `yaml` are resolved by npm at install; `prepare` is no longer load-bearing) |

### 1.3 Native supervisor distribution (host-build strategy)

No prebuilt binary ships (architecture- and libc-specific; shipping one risks the wrong-arch class R1-1 exposed). Instead, `resolveCleanup()` (src/executor/supervisorMode.ts) now works in tiers:

1. `dist/supervisor/cd-supervisor` (repository dev flow, produced by `npm run build`) — used when present; if present but failing strict validation, that is a **loud terminal failure** (no silent substitution).
2. Otherwise: a host-specific cache `~/.cache/checkdocket/cd-supervisor-<sha256(source)[0:16]>/cd-supervisor` (`CHECKDOCKET_CACHE_DIR` override; falls back to `tmpdir()` when no home). Missing or corrupt cache entry → **compile on first use** from the packaged `src/executor/supervisor.c` with `cc`/`gcc`/`clang` (`-O2 -Wall`), writing to a unique temp name and renaming (atomic; concurrent-safe).
3. Any candidate must pass strict ELF validation **and** the hardened runtime probe (section 3) before use.
4. No compiler / source / build failure → `process-group-only` with a reason naming the cause (graceful fallback preserved; receipt limitation line carries it).

This is a **runtime** build, not an npm lifecycle script — therefore npm 10, 11 and 12 behave identically, including npm 11/12 `allowScripts` blocking and npm 12 `EALLOWGIT`. Architecture support: whatever the host compiler produces (x64/arm64/etc. by construction); the 3.4 review's wrong-arch corruption class is rejected by validation + probe on every tier.

### 1.4 Installation evidence (actual commands, fresh environments)

Consumer matrix — for each npm (10.9.11, 11.21.3, 12.2.2): `npm pack` (scripts enabled) → `npm install <tarball>` into a fresh prefix (registry deps fetched) → run:

```
npm10:  install 0.9s  | checkdocket --version -> 0.2.0 | verify --execute -> PASS
         receipt: verdict PASS, check PASS, processCleanup subreaper-supervisor, tool 0.2.0
npm11:  install 0.8s  | same results
npm12:  install 0.7s  | same results   (prepare blocked by allowScripts — irrelevant; nothing depends on it)
```

Additional checks:

- **No compiler on PATH** (real npm-installed consumer, `PATH` containing only `node`+`git`, fresh cache): verify → PASS, `processCleanup: process-group-only`, limitation `Process cleanup: process-group only (supervisor not built: no usable C compiler (tried cc, gcc, clang)). …` ✓
- **`npm install --ignore-scripts`** from the tarball: works; bin runs (no lifecycle dependency) ✓
- **No `dist/` before packing**: `npm run clean && npm pack` (scripts enabled) → `prepare` rebuilds → complete tarball ✓ (packing with `--ignore-scripts` on a tree without `dist/` would of course ship nothing — packing requires a prior build; the documented pack flow runs with scripts).
- **Determinism**: pack from a clean tree byte-identical to pack with a warm tree (sha256 match) ✓
- **Dry-runs** (for the record): 62 files / 90.2 kB on npm 10/11/12, scripts on and off, measured before this report existed (with it: 63 files / 100.7 kB — see the §1.2 table) ✓ — and per the 3.4 review, dry-runs alone are treated as insufficient; the install-and-run evidence above is the operative proof.
- **In-suite packaging tests** (hermetic, no network): tarball content assertions (all 14 critical runtime modules present; `dist/tests`/`dist/supervisor` absent; bin shebang + mode 755; bin path and version in package.json), extracted-tree CLI `--version`, extracted-tree real `verify --execute` (node_modules linked — registry deps would be installed by npm for a real consumer), **on-demand build** (extracted tarball + empty cache → first run compiles → `subreaper-supervisor` + cache populated), **no-compiler degradation** (restricted PATH → honest fallback reason). All green.

Nothing was published; `private: true` remains.

---

## 2. Task 2 — R1-1: removal of the implicit shell fallback

### 2.1 The gap (as reproduced in the 3.4 review)

`executableFormat()` checked the first 4 bytes only. Files carrying the ELF magic but not valid executables (truncated header, wrong `e_machine`, ELF magic + shell payload) were classified `elf`, passed the gate, and — because glibc's `execvp` (used by both libuv's spawn and the supervisor's old `execvp(argv[start], …)`) falls back to `/bin/sh` on `ENOEXEC` — had their raw contents interpreted by a shell. Demonstrated end-to-end: a crafted payload produced a CLI **PASS** with its `touch` executed; a wrong-arch binary produced dash syntax errors attributed to the check.

### 2.2 New execution architecture

**Supervised path (Linux, default) — fallback-free by construction.** `src/executor/supervisor.c` no longer calls `execvp`. The child now:

1. resolves the name itself — a name containing `/` is used directly; a bare name is searched through `PATH` from the inherited environment (empty entries mean cwd, as `execvp`);
2. **opens** the first candidate that opens (`O_RDONLY | O_NOCTTY`; deliberately **not** `O_CLOEXEC` — see 2.4);
3. checks the format **through that same descriptor** (`pread`: ELF magic, or `#!` with a non-empty interpreter token; a directory fails the read with EISDIR);
4. **`fexecve()`s that descriptor** — the kernel executes byte-for-byte what was validated; there is no second path lookup and **no fallback of any kind**: `ENOEXEC` (malformed ELF, wrong arch, format-less file) surfaces as an error.

First-openable wins: an exec failure there is a hard error, never a silent move to another PATH candidate. New exit contract (shell-conventional): **126** = found but not executable (format refused, `EACCES`, kernel rejection, missing shebang interpreter), **127** = not found. `2` usage, `70` internal, `124` backstop, command status / `128+N` unchanged.

**Unsupervised path (fallback mode).** libuv spawns via `execvp`; userspace cannot remove the fallback from that path. The strict Node-side validation (2.3) runs before spawn on every path and rejects the entire malformed-ELF class; the residual validation→spawn window is documented (section 4, R1-2) and pinned by a test. This path only occurs on non-Linux hosts or degraded Linux (no compiler / failed probe / `CHECKDOCKET_NO_SUPERVISOR=1`).

### 2.3 Strict validation (`src/utils/execFormat.ts`)

`validateExecutable(path)` replaces magic-only classification for gating:

- **ELF**: magic + `e_ident` class (1/2) + version (1) + `e_type` ∈ {ET_EXEC, ET_DYN} + **`e_machine` must match the host architecture** (x64→0x3e, arm64→0xb7, arm→0x28, ia32→0x3, ppc64→0x15, s390x→0x16, riscv64→0xf3, loong64→0xfc; unknown host archs skip the machine check rather than risk false BLOCKs) + file large enough for the declared header.
- **shebang**: `#!` + optional leading `-` + whitespace, then a **non-empty** interpreter token (interpreter *existence* remains the kernel's call — a missing interpreter is a clean ENOENT error, exit 126/127, never a shell wrap).
- everything else (including empty files, directories, bare `#!`): unknown → BLOCKED.

Both `schedule.resolveExecutable()` paths (relative and PATH lookup) and the supervisor gate use it. Refusal reasons keep the historical phrase ("not an ELF binary or a shebang script") and add the concrete detail (e.g. `ELF e_machine 183 does not match host architecture x64 (expected 0x3e)`). The coarse `executableFormat()` export is kept for compatibility but is no longer used for gating. **Magic bytes alone are not claimed to establish executable validity anywhere in the code or docs.**

### 2.4 Kernel quirk found and handled

`fexecve()` on an **`O_CLOEXEC`** descriptor fails with `ENOENT` for *shebang scripts* on this kernel (6.1.176) — ELF is unaffected (isolated empirically: CLOEXEC+script→ENOENT, no-CLOEXEC+script→OK, ELF→OK either way). The supervisor therefore opens without `O_CLOEXEC` and closes the descriptor explicitly on every error path (on success the fd dies with the process image). Documented in the C source comment; regression-covered by the shebang tests.

### 2.5 Malformed ELF regression results (the brief's matrix)

All executed against the committed build (suite tests in `tests/integration/phase-3-5.test.ts`, plus a 16-case direct supervisor matrix):

| Case | CLI e2e | Direct supervisor | Payload ran? |
| --- | --- | --- | --- |
| Valid ELF (`/bin/echo`, `/bin/true`, symlink→ELF) | PASS (exit code propagates, e.g. 7) | exit 0 | n/a |
| Wrong-architecture ELF (real binary, `e_machine`→AArch64) | **BLOCKED/4**, reason names `e_machine` + host arch | **exit 126**, stderr "Exec format error" | **no** |
| Truncated ELF (magic + garbage) | **BLOCKED/4** | **exit 126**, "Exec format error" | **no** |
| ELF-magic shell payload (`touch <proof>`) | **BLOCKED/4**, proof file absent | **exit 126**, proof file absent | **no** |
| Shebang-less executable text | BLOCKED/4 (existing F-01 test) | exit 126 | no |
| Valid shebang script | PASS; arguments literal | PASS; literal argv preserved (`a b;c $(x) \| y &` arrives as one argv element) | n/a |
| Invalid shebang (missing interpreter) | FAIL, exit **126** (supervised) / ERROR "could not start" (unsupervised) — nothing runs, no shell wrap | exit 126 | no |
| Bare `#!` (2 bytes) | BLOCKED/4 ("shebang has no interpreter") | exit 126 | no |
| Symlinks: →ELF / →text / relative-outside / dangling | PASS / BLOCKED / BLOCKED ("resolves outside the repository") / ERROR | n/a | no |
| PATH resolution: valid shebang on PATH | PASS, literal args | (PATH search exercised: bare name resolved, exit 0) | n/a |
| PATH resolution: ELF-magic payload on PATH | BLOCKED/4, proof absent | n/a | no |
| Corrupted supervisor — text (3.3 fixture) | refused; process-group-only + "not an ELF executable" limitation; text never executed (existing F-01 test) | n/a | no |
| Corrupted supervisor — ELF magic but wrong arch (new) | refused; process-group-only + "not a valid ELF executable for this host" limitation | n/a | no |
| Missing executable | ERROR (unsupervised) / exit 127 (supervised) | exit 127 | no |
| Directory as executable | (validation: unknown → BLOCKED) | exit 126 ("Permission denied") | no |
| Empty file | BLOCKED/4 | exit 126 | no |

**No payload embedded in a malformed executable fixture runs anywhere in the suite** — every proof-file assertion is negative except the one test that deliberately pins the documented unsupervised residual (section 4).

---

## 3. Task 3 — R4-1: runtime probe hardening

### 3.1 The hole (3.4 review)

The old probe required only `status === 0` and "no surviving marker". An ELF-magic `/bin/sh` file containing `exit 0` that ignores its arguments passed the format gate, passed the probe, and produced a receipt claiming `subreaper-supervisor` with a check **PASS that never executed** (empty stdout).

### 3.2 Hardened probe

The probe command is now `/bin/sh <marker.sh> & touch <dir>/RAN; exit 42`, and `probeSubreaper()` requires **all three** observations:

1. the supervisor exits with status **42** (a do-nothing fake returns 0; a fake that merely hard-codes a status usually isn't 42 *and* fails observation 2);
2. the side-effect file **RAN** exists (proves the command actually executed — a do-nothing or status-only fake cannot produce it);
3. the uniquely-named marker process is **gone** when the supervisor exits (reparenting + sweep work; a pass-through fake leaves it alive — and the probe SIGKILLs it if found).

Probe directories are removed in a `finally` (as before); markers are killed on sight.

### 3.3 Behavior matrix (suite-verified)

| Candidate | Result |
| --- | --- |
| Real supervisor | **pass** (42 + RAN + marker swept) |
| Pass-through fake (`exec "$@"`, no subreaper) | **fail** (marker survives) — existing F-05 test preserved |
| Do-nothing fake (`exit 0`) | **fail** (status ≠ 42) — new |
| Status-only fake (`exit 42`, runs nothing) | **fail** (no RAN) — new |
| prctl-less supervisor (compiled variant, simulated blocked subreaper) | **fail** (marker survives) — new, honest degradation |
| Corrupted/magic-only supervisor | rejected earlier by strict validation (section 2) |

### 3.4 What the probe does and does not establish (documented)

`supervisorMode.ts`, `docs/trust-boundary.md` and the README now state explicitly: the probe confirms **behavior** on this host (the command runs, its status propagates, orphan reparenting works). It does **not** establish the binary's **origin or trustworthiness**: anyone who can write the supervisor path can imitate all three observations, and nothing here authenticates against a same-user attacker — that would require OS-level isolation. The 3.4 review's absolute phrasing ("must not claim subreaper cleanup" as if the probe were a proof) is corrected.

---

## 4. Task 4 — R1-2: validation vs. execution TOCTOU

### 4.1 Analysis

The 3.4 review demonstrated: `resolveExecutable()` validates, then `execute()` spawns by path — a file replaced between the two steps executes without revalidation (the replaced content ran; proof file created). A descriptor-based design was evaluated for practicality:

- **Supervised path — solved.** The supervisor opens the candidate, validates the format through that same fd, and `fexecve()`s it: the kernel executes the very bytes that were validated. The path-based race window for the executed file is closed. (Design note: `fexecve` requires a real open fd — an `O_PATH` descriptor cannot be validated-and-executed atomically this way, and `O_CLOEXEC` breaks shebang `fexecve` on Linux 6.1, see 2.4.) Residuals, documented: a shebang *interpreter* is still resolved by the kernel at exec time, and PATH candidates are searched by path before the winning descriptor is opened.
- **Unsupervised path — not solvable from userspace.** libuv spawns by path via `execvp`; there is no fd-based spawn API. Strict validation narrows the window (the malformed-ELF class is rejected before spawn) but a file swapped in after validation could still reach the fallback. This is now **explicitly documented** as a residual race (trust-boundary.md "Executable validation vs. execution (R1-2 residual race)", README limitations, run.ts code comment) and the docs no longer present pre-spawn validation as atomic execution verification.

### 4.2 Regression coverage

- Supervised: resolve (valid shebang) → **replace with ELF-magic payload** → execute → payload refused (exit ≠ 0), **proof file absent**. Green.
- Unsupervised (`CHECKDOCKET_NO_SUPERVISOR=1`): same sequence → the documented residual behavior (libuv fallback runs the replaced file; proof present). The test **pins the residual** with a comment: if a future libuv removes the fallback, the test fails and the docs get an improvement note.

### 4.3 Threat-model placement

The race requires a same-user concurrent process winning a milliseconds-wide window between validation and spawn — inside the documented no-sandbox/same-user boundary (a hostile check could equally replace files while running). It is not a privilege escalation; it is a contract-precision item, which is how it is now documented.

---

## 5. Task 5 — R2-1 receipt semantics and R3-1 signal handling

### 5.1 R2-1: exit codes 128+N

Under supervision a signalled command exits as `128+N` (shell convention) and the receipt decodes that range to a signal name. A command that **voluntarily exits** with 128+N (e.g. `process.exit(137)`) is therefore recorded identically (`signal: "SIGKILL"`). This ambiguity is inherent to the single exit-code channel — shells have exactly the same ambiguity with `$?` — and was rated Informational; a disambiguating status side-channel (e.g. an inherited fd carrying `WIFSIGNALED`+sig) was evaluated and judged disproportionate for this phase. What was done:

- **Documented** precisely in `docs/receipt-format.md` (new "Exit codes and signals" paragraph, including the full supervisor exit-code table 124/126/127/2/70) and in the `schedule.ts` decode comment;
- **Distinguished where practical**: unsupervised mode reports the real signal directly, so `exit 137` (signal null, "exit code 137") and a real SIGKILL (signal "SIGKILL") are distinguishable there;
- **Pinned by a regression test** covering both modes and both cases, including "no false `run.supervisor-killed` finding" in all of them;
- Related new contract documented: supervisor exit **126** (found but not executable — format refused, EACCES, kernel rejection, missing shebang interpreter) vs **127** (not found). The 3.4-observed "invalid shebang → 127" becomes 126 (the file *was* found); no in-repo test pinned the old value.

### 5.2 R3-1: CLI signals and attribution

- **SIGQUIT** is now handled like SIGINT/SIGTERM/SIGHUP (`src/cli/main.ts`): graceful stop — the running check is terminated via the supervisor, a receipt is written, exit 3. (Phase 3.4 behavior: immediate default death, no receipt; descendants were still protected by the backstop.)
- **Attribution**: the `run.interrupted` finding now names the initiating signal — "The run was interrupted by SIGINT." (first signal wins on repeats). `verify()` reads it lazily (getter) so a signal arriving after `verify()` starts is still captured.
- **No invented guarantees**: the docs state the handled set explicitly (INT/TERM/HUP/QUIT graceful; SIGKILL uncatchable — no receipt, backstop still enforces the check timeout; scratch directory leaks on verifier SIGKILL, documented) and add "No guarantee is made for signals beyond these."
- Suite tests: SIGINT/SIGQUIT/SIGHUP each assert exit 3 + receipt + finding naming the signal + orphan killed + no scratch leak; a SIGKILL test asserts no receipt + backstop kills the check + documents the scratch leak. The CLI's own SIGKILL behavior (immediate death, 0.002 s reap) was re-verified manually.

---

## 6. Validation results

### 6.1 Test suite

| Run | Node | npm | Tree | Result |
| --- | --- | --- | --- | --- |
| in-place (pre-commit) | 26.15.1 | 12.2.2 | working tree @ `90fb5f7` | **105/105** (0 skipped) |
| clean clone | 22.24.0 | 10.9.9 | clone @ `90fb5f7` | **105/105** |
| clean clone | 24.24.0 | 11.21.3 | clone @ `90fb5f7` | **105/105** |
| clean clone | 26.15.1 | 12.2.2 | clone @ `90fb5f7` | **105/105** |
| final in-place (post-format, docs state) | 26.15.1 | 12.2.2 | working tree incl. docs | **105/105** (0 skipped, 59.7 s) |

Test count: 78 → **105** (27 new: 11 R1-1 format matrix, 2 R1-2 TOCTOU, 4 R4-1 probe, 5 R5-1 packaging, 1 R2-1, 4 R3-1 signals). All pre-existing tests preserved; one assertion updated for intent-preservation: `cli.test.ts` "--version" now reads the version from `package.json` dynamically instead of pinning `0.1.0` (the bump to 0.2.0 broke the literal; the test's purpose is "--version prints the package version").

Note on an intermediate observation: the first Node 22/24 clean-clone attempts (run concurrently) showed pgrep-orphan failures; cause identified as the two suites' identical test markers (`sleep 41.41`, `61.0x`, …) cross-matching in each other's `pgrep` assertions — a harness artifact, not a product defect. Sequential re-runs: 105/105 each.

### 6.2 Adversarial probe suite (15 scenarios)

All 15 match the documented baseline exactly (P1 traversal→2, P2 relative-exe symlink→BLOCKED/4, P3 hooks, P4 info/exclude, P5 truncation-boundary token `[REDACTED]`, P6 SIGINT→3 no orphan, P7 orphan-after-timeout killed, P8 base=HEAD dirty→PASS, P9 env allowlist strict (`SECRETFAKE` absent), P10 short passEnv documented behavior, P11 forged verdict rejected, P12 skip-optional→INCOMPLETE, P13 config-outside→2, P14 repo-on-PATH→ERROR, P15 nested repo→clear error). Probe temp files cleaned.

### 6.3 Native supervisor matrix

Covered by the suite on all Node versions (F-02 hostile kill, F-03 four signals + escalation, F-04 backstop 124 + propagation, CD-REV-001 setsid/double-fork/unrelated-canary/fallback) **plus** the new phase-3.5 tests: fallback-free exec contract (126/127 matrix, section 2.5), strict supervisor gate (text + ELF-magic corruption), hardened probe (section 3.3), TOCTOU supervised path, on-demand build, no-compiler degradation.

### 6.4 Packaging tests

Section 1.4 (consumer matrix on npm 10/11/12, no-compiler, ignore-scripts, clean-tree determinism, dry-run record) + the five hermetic in-suite packaging tests.

### 6.5 Secret scan, zombies, strays

- Secret scan (67 committed files + working tree): no literal secret-shaped strings (GitHub/AWS/slack/JWT/npm-token/private-key/generic-assignment patterns); test tokens are runtime-constructed (`"ghp_" + "a1B2"*9`). Clean.
- Zombies: **none** attributable to checkdocket after all runs (the one `[sleep] <defunct>` seen during the session had ppid = the reviewer's own kernel-runner process — a harness artifact).
- Stray processes / probe dirs / scratch leaks: none after cleanup; the only transient entries during runs belonged to the concurrently-running clone suites' own tests. The documented verifier-SIGKILL scratch leak was re-verified and is cleaned by its test.

### 6.6 Lint, typecheck, final suite

- `biome ci .`: clean (exit 0; the single pre-existing info-level diagnostic remains; the new test file was format-normalized in the docs commit).
- `tsc --noEmit`: clean.
- Final in-place suite after the format pass (docs state): **105/105 pass, 0 fail, 0 skipped** (59.7 s).

---

## 7. Node and npm compatibility matrix

| Node | npm (bundled) | Suite (clean clone) | Tarball install → run | Notes |
| --- | --- | --- | --- | --- |
| 22.24.0 | 10.9.9 | 105/105 | ✓ `--version` 0.2.0, verify PASS, subreaper-supervisor | no `allowScripts` gating observed for the tarball flow; `prepare` runs at pack time |
| 24.24.0 | 11.21.3 | 105/105 | ✓ same | dependency `prepare` blocked by default (`allowScripts`) — no longer load-bearing |
| 26.15.1 | 12.2.2 | 105/105 | ✓ same | also blocks `git+…` fetching (`EALLOWGIT`) — irrelevant to the tarball flow; supervisor on-demand build works regardless |
| 26.15.1 | 10.9.11 / 11.21.3 (standalone) | — | ✓ pack + install matrix | cross-version packs verified identical (62 files, 90.2 kB) |

Engines remain `node >= 22`. No compiler on any tier ⇒ `process-group-only` with an honest reason (verified on npm 12 consumer and in-suite).

---

## 8. Documentation changes

- **README.md**: version 0.2.0; distribution section rewritten (tarball ships compiled CLI; on-demand supervisor build; npm 10–12 gating behavior; verified flows; dry-runs-not-sufficient note); execution contract rewritten (strict validation, fallback-free supervised exec, 126/127, non-atomic validation + residual); config comment; limitations extended (on-demand build, probe behavior-vs-trust, TOCTOU residual, signal handling, 128+N ambiguity).
- **docs/trust-boundary.md**: strict-validation bullet; probe hardened + behavior-not-trust paragraph; on-demand build; new "Executable validation vs. execution (R1-2 residual race)" bullet; verifier-death bullet updated (INT/TERM/HUP/QUIT graceful + attribution + SIGKILL scratch leak + no invented guarantees); fallback-mode reasons updated.
- **docs/receipt-format.md**: `run.interrupted` names the signal; `processCleanup` decision inputs updated; new "Exit codes and signals" paragraph (128+N ambiguity, supervisor exit-code table).
- **docs/reviewer-handoff.md**: test count 54 → 105; distribution note + links to the 3.4 review and this report.
- **docs/security-findings.md**: new "Phase 3.4 review → Phase 3.5 remediation" section with the R-findings status table.
- Historical reports (`phase-3-remediation-report.md`, `phase-3.3-remediation-report.md`) left untouched.

---

## 9. Remaining limitations (confirmed, as documented)

1. Unsupervised fallback mode retains the validation→spawn race residual (libuv `execvp`); narrowed by strict validation, documented, test-pinned. Supervised path closes it for the executed file; shebang interpreters are still kernel-resolved at exec time.
2. The runtime probe establishes behavior, not origin-trust; a same-user writer of the supervisor path can imitate the observations (OS isolation would be required to do better).
3. 128+N decode ambiguity under supervision (documented; unsupervised mode distinguishes; status side-channel remains a possible future improvement).
4. Same-user hostile code can still defeat cleanup (kills supervisor or verifier) — `run.supervisor-killed` records it; verdict never PASS.
5. Uncatchable supervisor death (SIGKILL/crash) disables sweep/backstop — reported, cleanup not claimed.
6. Fallback mode keeps 100 ms tracker sampling races; detached descendants may survive.
7. Verifier SIGKILL leaks its scratch directory (documented).
8. On-demand supervisor build needs a C compiler on the host; hosts without one get process-group-only (honest, receipt-reported). First-use compile adds ~1 s once per source hash (cached).
9. Pattern-based redaction; unsigned receipts; git-ignored files invisible (unchanged).
10. `private: true` — the package cannot be published to a registry as-is; distribution remains internal (tarball hand-off or source install). Publication would need the owner to lift `private` and re-verify.
11. F-06 (sweep pid-reuse) remains accepted-by-analysis; pidfd future hardening.

---

## 10. Reproduction pointers

- Throwaway workspace (auto-pruned scratch): `/workspace/hermes/profiles/saragozax/cache/scratch/cd-review/` — `clone22b/`, `clone24b/`, `clone26b/` (clean clones @ `90fb5f7`), `p35packs/` + `p35consumer-*` (packaging matrix), `logs/` (suite + clone + adversarial logs).
- Key commands: `npm test`; `git clone --branch phase-3-remediation <repo> c && cd c && npm ci && npm test`; `npm pack --pack-destination d` (npm 10/11/12) → `npm install d/checkdocket-0.2.0.tgz` in a fresh prefix → `./node_modules/.bin/checkdocket --version` + `verify --execute`; `NODEBIN=<node> python3 tests/adversarial/probe.py`.
- Original repository state at phase end: branch `phase-3-remediation`, commits `90fb5f7` + docs commit on top of baseline `7bc4157`; working tree clean; nothing pushed, published, registered, or merged.

*End of report. No security certification is claimed; merge/publication remains unapproved pending owner decision.*
