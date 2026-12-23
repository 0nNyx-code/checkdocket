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
