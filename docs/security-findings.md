# Security findings, 2026-12-22

Method: the delegated independent reviewer could not run (provider billing limit, HTTP 402), so an
equivalent adversarial probe suite (15 hostile-repository scenarios, run against the built CLI in
throwaway Git repos) plus the 52-test suite were executed directly. This is a self-review, not an
independent audit. No security certification is claimed.

The probe script is tests/adversarial/probe.py (not part of `npm test`; run it manually).

## Fixed in this revision (regression tests added)

| # | Finding | Severity | Reproduction | Fix | Test |
| --- | --- | --- | --- | --- | --- |
| P14 | A bare command name resolved from an absolute `PATH` entry located inside the repository executed repository-controlled code | High | `PATH=<repo>/tools:$PATH checkdocket verify --execute` with a check `executable: tool` and `<repo>/tools/tool` present: ran `echo evil`, verdict PASS | `resolveExecutable` skips `PATH` entries whose realpath is inside the repository | "a repository directory on PATH cannot shadow a bare command name" |
| P4 | `.git/info/exclude` could hide untracked changes with no signal at all | Medium | add `secret/` to `.git/info/exclude`, create the file, verify: empty change list, silent PASS | new `subject.local-exclude` warning finding when the file has active rules | "a local .git/info/exclude produces a warning, not silence" |
| (earlier) | Stale Python bytecode could turn a regression into PASS | High | same-size, same-mtime edit of `calc.py` after a prior import: unittest reported OK on broken code | checks run with a fresh `PYTHONPYCACHEPREFIX` per run | "stale Python bytecode in the tree cannot turn a regression into PASS" (verified red without the fix) |

## Verified safe (probe results, 2026-12-22)

- Lexical traversal in `workingDirectory` (`sub/../../sub`): rejected at config validation, exit 2.
- Relative executable that is a symlink to outside the repo: BLOCKED, exit 4.
- Token placed exactly at the output truncation boundary: redacted on both sides of the cut.
- Environment: child saw only `HOME,LC_CTYPE,PATH,PYTHONPYCACHEPREFIX,TMPDIR`; a `SECRETFAKE` variable was not passed.
- SIGINT during a running check: exit 3 (INCOMPLETE), no orphaned child, scratch directory removed.
- Forged receipt (verdict inconsistent with its own evidence): rejected by `report`, exit 2.
- `--config` pointing outside the repository: rejected, exit 2.
- `--skip` of the only check: INCOMPLETE, never PASS.
- Git hooks: the verifier runs no Git hooks; hooks firing during a manual `git commit` in the probe is normal Git behaviour, unrelated to checkdocket.

## Open, documented limitations (not fixed by design)

| # | Limitation | Why | Where documented |
| --- | --- | --- | --- |
| P7 | A grandchild that deliberately detaches (`setsid`/new process group) survives a timeout kill | Process-group kill cannot reach it; real isolation needs containers/user namespaces, out of MVP scope | README, docs/threat-model.md |
| P10 | `passEnv` values shorter than 6 characters are passed to checks and not redacted in excerpts | Redacting short strings would mask ordinary output everywhere | README, docs/threat-model.md, regression test pins the behaviour |
| P3-adjacent | Clean filters / other execution hooks in an existing `.git/config` apply to the verifier's own Git calls | The verifier reads an existing repo; hardening further means not verifying untrusted directories at all | docs/threat-model.md |
| — | Checks under `--execute` run with full user permissions: no sandbox, no network isolation, can read `/proc/<pid>/environ` of the verifier | Design decision; documented everywhere | README, docs/threat-model.md |
| — | Receipts are unsigned | v1 decision; consistency checks only | docs/receipt-format.md |

## Reproduction

```bash
# probe suite (Python, needs the built CLI)
node dist/src/cli/main.js --version   # ensure dist/ is current: npm run build
NODEBIN=$(command -v node) python3 tests/adversarial/probe.py

# full suites
npm run check
```

## Phase 2 (pre-release review prep, 2026-12-22)

| # | Item | Outcome |
| --- | --- | --- |
| Detached descendants (old P7 / review CD-REV-001) | Phase 2: `/proc` tracker. Phase 3 (2026-12-23): subreaper supervisor (`src/executor/supervisor.c`) — checks run under a `PR_SET_CHILD_SUBREAPER` process that sweeps reparented descendants by pid attribution after the check exits, plus a backstop timeout if the verifier is SIGKILLed. Two bugs found and fixed during remediation: the supervisor's /proc parser (state field mis-parsed, sweep never matched) and the tracker's BFS pruning (children of recorded processes never explored). | FIXED on Linux with a C compiler: setsid+immediate-exit escape, double-fork daemons, SIGTERM/timeout cleanup and verifier-SIGKILL cleanup all reproduced dead (tests in tests/integration/security-remediation.test.ts). Fallback mode (no compiler / non-Linux / CHECKDOCKET_NO_SUPERVISOR=1) keeps phase-2 behavior and is reported honestly via runner.processCleanup + a limitation line. |
| passEnv short values (old P10) | Was: values <6 chars never redacted. Now: variable names declared in `passEnv` are redacted in assignment contexts (`TOK=...`, `"TOK": ...`) at any value length; bare short values still cannot be matched without false positives | Improved; residual documented; test pins both halves |
| Trust boundary | New docs/trust-boundary.md: exactly what `--execute` enforces and what it does not | Documentation |
| Unsigned receipts | Already in receipt-format.md, README, limitations list; reviewer-handoff.md repeats it as expected property 8 | Verified present |
| Isolation research | `unshare --user` EPERM in this container; no writable cgroup v2; no bubblewrap. Recorded in ROADMAP.md item 8 | Research only, nothing installed |
| Reviewer handoff | New docs/reviewer-handoff.md | Documentation |

Test count after phase 2: 54 (was 52). Clean-clone re-runs on Node 22/24/26 repeated after these
changes; see docs/test-log-2026-12-22.txt (appended below after the run).

## Phase 3.2 audit → Phase 3.3 remediation (2026-12-23)

The Phase 3.2 independent native-supervisor audit (owner-commissioned; report at
`/workspace/proj/checkdocket-phase-3.2-review.md`, outside the repo) falsified or qualified four
claims. Status after this revision:

| # | Audit finding | Severity | Final status | Evidence |
| --- | --- | --- | --- | --- |
| F-01 | "No shell" falsified: glibc `execvp` ENOEXEC fallback runs shebang-less executables through `/bin/sh` (reproduced on Node 22/24/26; corrupted supervisor text shell-executed) | Medium | **Fixed.** `src/utils/execFormat.ts` classifies executables (ELF / shebang / unknown); unknown format is BLOCKED (exit 4) for check executables (both resolution paths) and the supervisor binary; fallback reason recorded in the receipt. Docs now state the precise execution contract (shebang scripts use their interpreter by design). | tests/integration/phase-3-3.test.ts: shebang-less BLOCKED + proof file never created; PATH-shadow refusal; ELF control; shebang literal-args control; corrupted-supervisor test (dist copy) |
| F-02 | "Reliably cleaned up" not robust against a hostile check: check kills its own supervisor (ppid), sweep/backstop die with it (8/8 reproduced; orphans survived) | Medium | **Mitigated + documented.** New `run.supervisor-killed` finding (severity `incomplete`) when the supervisor dies by signal; verdict never PASS; cleanup explicitly not claimed; verifier-side tracker retained. Hostile-check caveat added to trust-boundary/README. Not "fixed": same-user hostile code can always defeat same-user cleanup without OS isolation. | phase-3-3 test: hostile kill → finding present + non-PASS verdict; audit matrix B9 re-run |
| F-03 | Supervisor handled only SIGTERM/SIGINT; SIGHUP killed it unswept (child orphaned, reproduced) | Medium | **Fixed.** SIGHUP and SIGQUIT now handled like SIGTERM/SIGINT (forward, escalate, sweep). No promises made about uncatchable SIGKILL. | phase-3-3 tests: one per signal (TERM/INT/HUP/QUIT), each asserting exit 143 + orphan swept; audit SIGHUP re-run |
| F-04 | Documented backstop exit 124 unreachable; actual was 137 | Low | **Fixed (option B).** Backstop now exits 124 as documented; normal exit codes unchanged (42→42, SIGTERM→143). | phase-3-3 tests: backstop 124 + propagation controls |
| F-05 | prctl faked/blocked at runtime → receipt would still claim `subreaper-supervisor` while the sweep is a no-op | Low | **Mitigated.** `resolveCleanup()` (cached, single source of truth for spawn + receipt) gates on: binary exists, ELF format, and a **runtime subreaper probe** (noexec-safe marker script; survives ⇒ probe fails ⇒ fallback with reason). `CHECKDOCKET_NO_SUPERVISOR=1` and no-compiler paths unchanged and honest. Not reproducible on this host (prctl works; probe verified true for the real binary, false for a fake stub). | phase-3-3 tests: probe true/false + marker cleanup; env-switch reason; receipt-mode-matches-decision |
| F-06 | Sweep kill-by-pid lacks starttime guard | Low | **Accepted (analysis).** Safe by construction: a reparented orphan can only be reaped by its new parent (the supervisor), and the supervisor reaps only after the kill pass, so the pid cannot be recycled onto an unrelated process first. pidfd would remove the argument entirely; recorded, not implemented. | audit report §5 F-06 |
| F-07 | npm tarball would exclude `dist/` (gitignore fallback); no distribution strategy | Low | **Addressed (docs/config, not published).** Explicit `files` field + `prepare: npm run build` (host-build strategy); README documents source-build installation, architecture expectations, and the npm 10-vs-11 `prepare` behavior difference; packaging verified by dry-run only. | `npm pack --dry-run`; clean-clone runs on Node 22/24/26 |

Test count after phase 3.3: 78 (63 + 15). Clean-clone re-runs on Node 22.24.0 / 24.24.0 / 26.15.1
(78/78 each). The 15-scenario adversarial probe and the full phase-3.2 audit matrix (B1–B12, deep
chain, canary, zombie/scratch scans) were re-run against this build with the results recorded in
docs/phase-3.3-remediation-report.md. Nothing was published, pushed, or registered; no merge.

## Phase 3.4 review → Phase 3.5 remediation (2026-12-24)

The Phase 3.4 independent release-candidate review (owner-commissioned; report at
`/workspace/proj/checkdocket-phase-3.4-final-review.md`, outside the repo) reviewed commits
`40fdaf1`/`7bc4157` and confirmed the phase-3.3 runtime remediations, but falsified or qualified
the packaging and format-validation claims. Status after phase 3.5 (see
`docs/phase-3.5-remediation-report.md` for the full before/after and evidence):

| # | Review finding | Severity | Final status | Evidence |
| --- | --- | --- | --- | --- |
| R5-1 | npm tarball unusable: only `dist/src/cli/main.js` shipped (npm force-includes the bin target); a clean consumer crashes with `ERR_MODULE_NOT_FOUND` and cannot build (no tsconfig, tsc devDep-only); the README git-url strategy unverified; npm 11/12 block dep `prepare` (`allowScripts`), npm 12 blocks git deps (`EALLOWGIT`) | High (distribution) | **Fixed.** Tarball now ships compiled `dist/` (minus `dist/tests`, minus the host-specific `dist/supervisor`); consumers need Node + Git only, never TypeScript. The supervisor is compiled on the consumer host on first use from the packaged source and cached (`~/.cache/checkdocket`, `CHECKDOCKET_CACHE_DIR` override) — a runtime build, not a lifecycle script, so npm 10/11/12 behave alike; no compiler ⇒ honest `process-group-only` fallback. Version 0.2.0. Verified: pack → fresh-prefix install → `--version` → real `verify --execute` on npm 10.9.11 / 11.21.3 / 12.2.2, with and without a compiler; clean-tree pack identical; `--ignore-scripts` install works. | phase-3-5 tests (5 packaging tests incl. on-demand build + no-compiler degradation); manual consumer matrix (report §6) |
| R1-1 | `executableFormat()` checked ELF magic only; malformed/wrong-arch ELF passed the gate and was still shell-wrapped by the glibc `execvp` ENOEXEC fallback (proved on both spawn paths; a crafted ELF-magic payload produced a CLI PASS with its `touch` executed) | Medium | **Fixed.** Strict validation (`validateExecutable`): ELF class/version/`e_type`/`e_machine`-vs-host + minimum header size; shebang must have a non-empty interpreter. The supervisor no longer uses `execvp` at all: open → format gate on the same fd → `fexecve` (never falls back); `ENOEXEC` is now a hard error. New supervisor exit contract: 126 found-but-not-executable, 127 not found. ELF-magic payloads are BLOCKED before spawn on both paths; no payload fixture runs anywhere in the suite. | phase-3-5 tests (11 format-matrix tests incl. payload/truncated/wrong-arch/PATH/symlinks/direct-supervisor); 16-case direct supervisor matrix |
| R4-1 | Runtime probe passed a do-nothing ELF-magic fake: receipt claimed `subreaper-supervisor` and a check PASSed without ever executing | Low | **Fixed.** Probe now requires the command to run (side-effect file), propagate a distinctive status (42), and leave no surviving marker; do-nothing and status-only fakes fail; pass-through and prctl-less fakes still fail; real supervisor passes. Probe documented as behavior-confirmation, not origin-trust. | phase-3-5 tests (4 probe tests incl. prctl-less variant) |
| R1-2 | Executable validation and execution not atomic; a file replaced between validation and spawn executes unchecked (demonstrated) | Low | **Fixed (supervised) + documented residual (unsupervised).** The supervisor executes the very descriptor it validated (`fexecve`), closing the path-based race for the executed file. Unsupervised fallback mode keeps a documented residual (libuv spawns by path via execvp); pinned by a test and trust-boundary wording. Pre-spawn validation is no longer presented as atomic verification. | phase-3-5 tests (2 TOCTOU tests); docs/trust-boundary.md R1-2 section |
| R2-1 | Legitimate `exit 137` indistinguishable from real SIGKILL under supervision (128+N single-channel ambiguity) | Informational | **Documented + pinned.** Inherent to the shell-compatible exit-code channel (shells have the same ambiguity); unsupervised mode distinguishes the cases. Documented in receipt-format.md; regression test pins both modes. A status side-channel remains a possible future improvement. | phase-3-5 test (R2-1); docs/receipt-format.md |
| R3-1 | CLI did not handle SIGQUIT (died without a receipt; backstop protected descendants); `run.interrupted` did not name the initiating signal; SIGHUP handling undocumented | Informational | **Fixed.** CLI now handles SIGINT/SIGTERM/SIGHUP/SIGQUIT gracefully (receipt + exit 3); the finding names the signal (first one wins); docs updated; no guarantees invented for other signals or SIGKILL. | phase-3-5 tests (4 signal tests incl. SIGQUIT + SIGKILL-backstop) |
| D1 | Doc inaccuracies: `reviewer-handoff.md` "54 tests"; F-01 contract claims overstated for malformed ELF; trust-boundary signal list incomplete | Low | **Fixed.** Test counts corrected (105); README/trust-boundary/receipt-format rewritten for the phase-3.5 contracts; handoff links the review + report. | docs diff in commit 2 |

Test count after phase 3.5: 105 (78 + 27). Clean-clone runs on Node 22.24.0 / 24.24.0 / 26.15.1
(105/105 each, npm 10.9.9 / 11.21.3 / 12.2.2). The 15-scenario adversarial probe, lint, typecheck,
secret scan and zombie/scratch scans were re-run against this build (report §7). Nothing was
published, pushed, registered, or merged; branch `phase-3-remediation` only.


## Phase 3.6 review → Phase 3.6.1 remediation (2026-12-24)

The independent Phase 3.6 final review (owner-commissioned; report at
`/workspace/proj/checkdocket-phase-3.6-final-review.md`, outside the repo) reviewed HEAD
`cb65610` and confirmed the phase-3.5 runtime and distribution work — no Critical/High findings —
but found three Medium issues, all in the on-demand supervisor cache tier introduced by phase 3.5.
Status after phase 3.6.1 (see `docs/phase-3.6.1-remediation-report.md` for the full before/after
and evidence; implementation commit `9a4dbea`):

| # | Review finding | Severity | Final status | Evidence |
| --- | --- | --- | --- | --- |
| F-36-01 | Unwritable cache directory aborted verification with `Internal error` (exit 5, **no receipt**, scratch leak): `mkdirSync` in `tryCompile` sat outside the error boundary despite a "never throws" contract | Medium | **Fixed.** Every cache-tier filesystem operation is guarded and reported as a reason; `resolveCleanup()` has a defense-in-depth outer catch so ANY unexpected failure degrades to an honest `process-group-only` receipt instead of aborting the run. Receipt reasons keep the errno but redact absolute verifier paths. Regression: read-only cache dir, missing parents, non-creatable path. | `tests/integration/cache-security.test.ts` (F-36-01 ×2); manual reproduction in the report §6 |
| F-36-02 | A directory at the binary cache-entry path crashed with `EISDIR` (`rmSync` throws on directories; `force` only suppresses `ENOENT`): exit 5, **no receipt** | Medium | **Fixed.** Entry type is inspected via `lstat` before anything is touched: empty directory → non-recursive `rmdir` + safe rebuild; non-empty directory → refused, left untouched (the cache tier performs **no recursive deletion**); symlink → unlinked (target preserved) + rebuild; regular file → removed only when invalid/unsafe. Regression: empty dir, non-empty dir (content survives), symlink, corrupt file, valid reuse. | `cache-security.test.ts` (F-36-02 ×4) |
| F-36-03 | Unsafe cache permissions silently accepted: a `0777` cache entry was used as-is; on a `umask 000` host the compiled binary itself was world-writable — a cross-user supervisor-replacement vector on shared hosts | Medium | **Fixed.** Directories checkdocket creates are `0700`; compiled binaries are explicitly `chmod 0755` (umask-independent); cache root and entries are validated for ownership (uid) and mode — group/other-writable, foreign-owned, or owner-non-executable entries/locations are refused (rebuilt or honest fallback), never silently accepted; the effective entry is re-validated after install and before execution. Scope is honest: POSIX checks against other users/misconfiguration on the Linux-only tier; **not** protection against a same-user attacker, and the behavior probe remains a behavior check, not an authenticity check. Regression: 0777, 0666, group-writable dir, umask 000. | `cache-security.test.ts` (F-36-03 ×4) |
| F-36-04 | Interrupted compilation left `*.tmp` litter in the cache | Informational | **Fixed.** Stale `*.tmp` files (>1 h, matching checkdocket's own pattern) are swept after a successful install; unrelated cache content is never touched. | `cache-security.test.ts` (lifecycle sweep) |
| F-36-06 | Probe-failure reason conflated spawn errors (EACCES) with behavioral failures | Informational | **Partially addressed.** The 0666/no-owner-exec case is now rejected *before* the probe (rebuilt), so the most common spawn-error trigger no longer produces the misleading reason; the generic probe wording is unchanged (API stability for existing tests). | code + `cache-security.test.ts` (0666) |
| F-36-07 | Doc staleness: `reviewer-handoff.md`/`threat-model.md` pre-3.5 "format-checked … can never" wording; `implementation-status.md` "52 tests" | Informational | **Fixed.** Wording updated to the strict-validation/fallback-free contracts; counts corrected (119). | docs diff in commit 2 |
| F-36-08 | Relative `CHECKDOCKET_CACHE_DIR` is cwd-relative; a cache inside the verified repo trips `subject.changed-during-run` | Informational | **Documented.** README + trust-boundary now state: absolute paths, outside the repository. Behavior unchanged (relative still resolves against cwd). | docs diff |
| F-36-09 | `format_ok()` overwrote the kernel errno with `EACCES` on read failure | Informational | **Fixed.** The kernel errno (EISDIR, EIO, …) is preserved; `EACCES` is only a fallback when none was set. | `src/executor/supervisor.c` |

Also corrected in the 3.6.1 report (attribution, not code): the phase-3.6 review attributed two
scratch-directory leaks to the F-36-01/F-36-02 crash paths; re-reproduction at `cb65610` shows
crashes do **not** leak scratch (`runChecks`' `finally` cleans up even when the exception
propagates) — the observed leaks came from uncatchable verifier death (SIGKILL / interrupted
builds), the already-documented limitation.

Test count after phase 3.6.1: 119 (105 + 14 cache-security). Clean-clone runs on Node 22.24.0 /
24.24.0 / 26.15.1 (119/119 each, npm 10.9.9 / 11.21.3 / 12.2.2); tarball pack → fresh-prefix
install → real `verify --execute` re-verified on all three npm versions, with and without
`--ignore-scripts`; 15-scenario adversarial probe, lint, typecheck, secret scan and
process/zombie/scratch scans re-run (report §7/§9). Nothing was published, pushed, registered, or
merged; branch `phase-3-remediation` only. No security certification is claimed.
