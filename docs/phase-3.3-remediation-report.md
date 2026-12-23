# CheckDocket Phase 3.3 — Targeted Security Remediation Report

- **Date:** 2026-12-23
- **Branch:** `phase-3-remediation` (local only)
- **Baseline:** `0917308` (Phase 3.1) — untouched
- **Code commit:** `40fdaf1` (source + tests + package.json); this report and the documentation updates follow as the branch HEAD at handoff
- **Scope owner decision:** approved for targeted remediation; **not** approved for merge or publication
- **Inputs:** owner brief + `checkdocket-phase-3.2-review.md` (independent audit report, outside the repo)
- **Disclosure:** the implementing agent is the same agent that built phases 1–3.1. Every regression test below was executed against the committed build; findings from the audit were re-verified, not taken on trust.

---

## 1. Findings and final status

| # | Audit finding | Severity | Status after Phase 3.3 |
| --- | --- | --- | --- |
| F-01 | glibc `execvp` ENOEXEC fallback shell-wraps shebang-less executables; "no shell" claim false | Medium | **Fixed** — format validation before spawn (ELF / shebang accepted; unknown format BLOCKED, exit 4), for check executables (both resolution paths) and the supervisor binary; precise execution contract documented |
| F-02 | Hostile check kills its own supervisor → sweep/backstop die; orphans survive (8/8) | Medium | **Mitigated + documented** — `run.supervisor-killed` finding (`incomplete`, verdict never PASS); hostile-check caveat in trust-boundary/README; not claimable as fixed: same-user hostile code defeats same-user cleanup without OS isolation |
| F-03 | Supervisor handled only SIGTERM/SIGINT; SIGHUP killed it unswept | Medium | **Fixed** — SIGHUP and SIGQUIT handled identically (forward → escalate → sweep); no promises for uncatchable SIGKILL |
| F-04 | Documented backstop exit 124 unreachable (actual 137) | Low | **Fixed (option B)** — backstop exits 124 as documented; normal exit propagation unchanged |
| F-05 | prctl faked/blocked at runtime → receipt would still claim `subreaper-supervisor` | Low | **Mitigated** — cached `resolveCleanup()` gates on binary presence, ELF format, and a runtime subreaper probe; fallback reason recorded in receipt limitation |
| F-06 | Sweep kill-by-pid lacks starttime guard | Low | **Accepted (analysis)** — safe by construction (reparented orphan can only be reaped by the supervisor, which reaps only after the kill pass, so the pid cannot be recycled onto an unrelated process first); pidfd noted as the eventual hardening |
| F-07 | npm tarball would exclude `dist/`; no distribution strategy | Low | **Addressed (config + docs, unpublished)** — explicit `files` field + `prepare` script; host-build strategy documented; verified by dry-run only |

---

## 2. Code changes (commit `40fdaf1`)

| File | Change |
| --- | --- |
| `src/utils/execFormat.ts` (new) | `executableFormat(path)` → `"elf" \| "shebang" \| "unknown"` from the first 4 bytes (`\x7fELF` / `#!`); documented rationale (glibc execvp ENOEXEC fallback) |
| `src/executor/supervisorMode.ts` (rewritten) | `resolveCleanup()` — cached single source of truth (spawn and receipt can never disagree); gates: platform → env switch → binary presence → **ELF format** → **runtime subreaper probe**; `CleanupDecision {mode, path, reason}`; `probeSubreaper()` orphans a uniquely-named marker *script path* (noexec-/tmp-safe: nothing is executed from disk by the probe itself), spawns the supervisor with it, and after the supervisor exits scans `/proc` cmdlines — a survivor means reparenting is faked/blocked, so the marker is killed and the probe fails; `resetCleanupCache()` test hook |
| `src/executor/run.ts` | Uses `resolveCleanup().path`; new `ExecResult.supervisorKilled = supervisor !== null && signal !== null` |
| `src/checks/schedule.ts` | `resolveExecutable`: unknown-format executables → `BLOCKED` with a clear diagnostic (relative path *and* first-PATH-match cases); `ScheduledCheck.finding?`; emits `run.supervisor-killed` (`incomplete`) when the supervisor died by signal, stating cleanup cannot be established |
| `src/core/verify.ts` | Receipt uses `resolveCleanup()` for `runner.processCleanup` and the fallback limitation line (now carrying the concrete reason); check-level findings merged into receipt findings |
| `src/executor/supervisor.c` | `sigaction` for SIGHUP and SIGQUIT (same handler: forward SIGTERM to the command's group, 0.8 s escalation, sweep); backstop returns **124**; header comment documents signal coverage and the uncatchable-termination limit |
| `package.json` | `"files": ["src","schemas","scripts","docs"]`, `"prepare": "npm run build"` |
| `tests/integration/phase-3-3.test.ts` (new) | 15 regression tests (see §3) |
| Docs | README (execution contract, distribution strategy, cleanup limitation), `docs/trust-boundary.md` (precise no-shell contract, probe, signals, 124, hostile-check caveat, supervisor-killed), `docs/receipt-format.md` (new finding, probed processCleanup), `docs/threat-model.md`, `docs/reviewer-handoff.md` (property 3 restated precisely), `docs/security-findings.md` (Phase 3.3 table) |

---

## 3. Regression test evidence (15 new; suite 63 → 78, all green)

From `tests/integration/phase-3-3.test.ts`, run via `npm test` (which builds first):

- **F-01** ELF control (`/bin/echo`) → PASS; shebang script with a metacharacter-laden argument (`a b;c $(echo injected) | pipe &`) arrives as one literal argv element → PASS; **shebang-less executable → BLOCKED exit 4 and the embedded `touch <proof>` never ran** (proof file asserted absent); PATH lookup refuses an unknown-format first match instead of shadowing; **corrupted supervisor binary** (full dist copy with text "supervisor") → check still PASSes *unsupervised*, receipt says `process-group-only` + limitation naming the ELF refusal, and the corrupted text was never shell-executed.
- **F-02** hostile check killing the supervisor → receipt contains `run.supervisor-killed`, verdict ≠ PASS.
- **F-03** one test per signal (SIGTERM, SIGINT, SIGHUP, SIGQUIT) against `cd-supervisor` directly: supervisor exits 143 (command's status after forwarded SIGTERM) and the detached orphan is swept — SIGHUP/SIGQUIT previously killed the supervisor unswept (audit A3).
- **F-04** backstop: `--timeout-ms 200 -- sleep 30` → exit **124**, command dead; controls: normal exit 42 → 42, SIGTERM → 143.
- **F-05** `probeSubreaper(real supervisor) === true`; `probeSubreaper(fake stub supervisor) === false` and the probe's marker process is cleaned (no `cdprobe` leftovers); `resolveCleanup()` reflects `CHECKDOCKET_NO_SUPERVISOR=1` with reason; receipt `processCleanup` equals the decision actually used, and the limitation line appears in fallback.

Harness note (documented in the audit report §8): the corrupted-supervisor test must mirror the repo layout (`base/dist/...`, `base/package.json`, `base/schemas`, `node_modules` symlink) because `meta.ts`/`load.ts` resolve the package root three levels above `dist/src/utils/`.

---

## 4. Node compatibility

Clean clones of the branch, documented flow (`npm ci --ignore-scripts` + `npm run build` + `npm test`):

| Node | npm | build | supervisor | tests |
| --- | --- | --- | --- | --- |
| v22.24.0 | 10.9.9 | ok | built | **78/78** |
| v24.24.0 | 11.21.3 | ok | built | **78/78** |
| v26.15.1 | 10.9.9 | ok | built | **78/78** |

Packaging observation (F-07): plain `npm ci` (with scripts) ran `prepare` on npm 11.21.3 but **not** on npm 10.9.9 — the documented flow therefore keeps an explicit `npm run build`, and CI uses `npm ci --ignore-scripts` + build. This difference is now documented in the README.

---

## 5. Native supervisor behavior (re-verified on this build)

Full phase-3.2 audit matrix re-run against the new build:

```text
B1 setsid+process.exit(0) x3      0 orphans            B7  timeout+setsid           TIMEOUT, orphan=''
B2 double-fork                     orphan=''           B8  verifier SIGKILL         orphan='' (backstop)
B3 nested 3-level                  orphan=''           B9  hostile supervisor-kill  FAIL + run.supervisor-killed;
B4 spawn-during-cleanup            orphan=''               orphan survives (documented F-02 limitation)
B5 SIGTERM  cli_exit=3 orphan=''   B6 SIGINT cli_exit=3 orphan=''
B10 external SIGKILL of supervisor  run.supervisor-killed recorded; tracker killed the recorded orphan
B11 2000-spawn churn               check hit its own EMFILE -> honest FAIL; canary alive
B12 10 consecutive runs            10/10 clean PASS (subreaper-supervisor)
SIGHUP direct                      supervisor exit 143, orphan swept (F-03 fix)
deep chain 20 generations          innermost swept
zombies 0 (after harness reaping)  unrelated 600 s canary survived every scenario
```

The 15-scenario adversarial probe (`tests/adversarial/probe.py`) re-ran with the same results as the
phase-2/3.1 baseline (traversal rejected, symlink BLOCKED, redaction holds, env allowlist strict,
forged verdict rejected, etc.).

---

## 6. Runtime fallback verification

- **No compiler:** `build-supervisor.mjs` with an empty PATH → "no usable C compiler; process-group cleanup only", exit 0, no binary; CLI then reports `process-group-only` + limitation (unchanged behavior, reason text now included).
- **`CHECKDOCKET_NO_SUPERVISOR=1`:** `process-group-only`, reason `CHECKDOCKET_NO_SUPERVISOR=1` in the limitation line.
- **Non-ELF supervisor binary:** refused by the format gate → fallback with reason "not an ELF executable; refusing the implicit /bin/sh fallback"; corrupted text never executed (tested).
- **Runtime probe:** true for the real supervisor on this host (prctl subreaper verified working); false for a stub that merely execs the command — and the probe kills its own marker process. The probe is noexec-`/tmp`-safe by construction (the marker is a script *path* passed to `sh`, never executed from disk by the probe).
- **Disagreement impossibility:** `resolveCleanup()` is computed once per process and cached; `run.ts` (spawn) and `verify.ts` (receipt) read the same decision.

---

## 7. Packaging inspection (dry-run only; nothing published)

- `package.json`: `private: true` (publishing blocked), `bin` → `dist/src/cli/main.js`, new `files: ["src","schemas","scripts","docs"]` and `prepare: "npm run build"`.
- `npm pack --dry-run --ignore-scripts` (41 entries): source + schemas + scripts + docs + README/LICENSE/package.json, **plus** `dist/src/cli/main.js` — npm always includes the `bin` target file even when excluded by `files`. The supervisor binary is **not** in the tarball; it is compiled on the consumer's host by `prepare`/`npm run build`, so architecture/libc always match. This is the documented **build-from-source, host-compiled** strategy; a future publication must keep it (or add per-platform artifacts deliberately). Note the bin-entry file only works after a build — `prepare` covers git installs on npm ≥11; the README documents the explicit-build flow for everything else.
- No `.npmignore` exists; with the explicit `files` field, `.gitignore` no longer decides package contents.

---

## 8. Remaining limitations (unchanged or newly documented)

1. **No sandbox.** Checks run with full user permissions; a hostile check can kill the supervisor (F-02) or the verifier. `run.supervisor-killed` records the former; nothing can fully mitigate same-user hostile code without OS isolation (namespaces/containers — ROADMAP).
2. **Uncatchable supervisor death** (SIGKILL, crashes) still disables sweep/backstop; the receipt reports it, cleanup is not claimed.
3. **Fallback mode** (non-Linux, no compiler, env switch, format/probe failure) keeps the phase-2 tracker semantics: 100 ms sampling races; detached descendants can survive.
4. **Scratch directories leak after verifier SIGKILL** (documented phase-2 limitation, unchanged).
5. **Redaction** remains pattern-based; `passEnv` values <6 chars in assignment contexts are covered by name-based redaction, bare short values still cannot be matched without false positives.
6. **Receipts are unsigned**; consistency checks only.
7. **npm `prepare` behavior varies** (npm 10 vs 11 on `npm ci`); the documented flow does not depend on it.
8. **F-06 accepted by analysis** (sweep pid-reuse argued safe by construction); pidfd remains a future hardening.
9. Name `checkdocket` remains an internal working name; trademark databases were not searchable programmatically.

---

## 9. Verification commands executed (all on this server)

```bash
npm run lint            # clean (info-level only)
npm run typecheck       # clean
npm test                # 78/78 (build + node --test, concurrency 1)
# clean clones, documented flow, Node 22.24.0 / 24.24.0 / 26.15.1: 78/78 each
TMPDIR=$TMPDIR python3 tests/adversarial/probe.py     # 15 scenarios, baseline results
# phase-3.2 audit matrix re-run (B1–B12, SIGHUP direct, deep chain, canary, zombie/scratch scans)
npm pack --dry-run                                  # source-only tarball, as documented
git status --porcelain                              # clean after commits
```

## 10. Commit hashes

- `0917308` — baseline (Phase 3.1), untouched
- `40fdaf1` — Phase 3.3 code + tests + package.json
- branch HEAD at handoff — this report + documentation updates

No merge, no push, no publication, no registration. No security certification is claimed; this
report documents what was changed, executed, and verified, and what remains limited.
