# Phase 3.1 — Medium findings remediation report

- **Date:** 2026-12-23
- **Baseline:** `74b6f65` (main, untouched)
- **Branch:** `phase-3-remediation`, commits `a55bc98` (fixes + tests + docs) and the report commit
- **Scope:** CD-REV-001 (detached descendant escape) and CD-REV-002 (secret-shaped paths in receipts), per the owner-approved phase brief. Nothing was published, pushed, or registered.

## 1. Changes made

### CD-REV-001 — detached descendant escape

**Decision:** implement the owner-suggested `PR_SET_CHILD_SUBREAPER` supervisor rather than a
heuristic sweep. Name-based or session-wide killing was explicitly rejected as unsafe.

New component `src/executor/supervisor.c` (~170 lines, Apache-2.0 header), compiled at build time
by `scripts/build-supervisor.mjs` (never fails the build; falls back honestly without a compiler):

1. The executor spawns each check as `cd-supervisor --timeout-ms <N> -- <exe> <args...>` instead of
   `<exe> <args...>` (Linux only; `CHECKDOCKET_NO_SUPERVISOR=1` forces the old path).
2. The supervisor marks itself `PR_SET_CHILD_SUBREAPER`, forks the check into its own process group.
3. Orphaned descendants of the check (setsid sessions, double-fork daemons) are reparented **to the
   supervisor** instead of init.
4. When the check exits (normally, by timeout, or by forwarded SIGTERM/SIGINT), the supervisor
   SIGKILLs and reaps **exactly the processes reparented to it**. Attribution is by parent pid
   alone — no name matching, no session-wide kills, unrelated processes cannot be reached.
5. Backstop timeout: if the verifier that spawned the supervisor is SIGKILLed, the supervisor
   terminates the check itself at `timeout + 2 s` (the verifier's own timer wins the race in the
   normal case), sweeps, and exits.
6. Signal handling is preserved: SIGTERM/SIGINT to the supervisor are forwarded to the check's
   process group, escalated to SIGKILL after 0.8 s, then swept.

The verifier-side `/proc` tracker (`processTree.ts`) and process-group kill are preserved as the
fallback path and as defense in depth. The receipt now carries `runner.processCleanup`
(`subreaper-supervisor` | `process-group-only`); fallback runs also get a limitation line.

**Two latent bugs found and fixed during remediation** (both would have made the phase-2/3 cleanup
unreliable; both pre-date this branch):

- `supervisor.c` initially parsed the `/proc/<pid>/stat` *state* field with `strtol`, so the ppid
  parse always failed and the sweep could never match a process. Fixed with `sscanf(" %c %ld")`.
- `processTree.ts` `scan()` pruned BFS traversal at already-recorded pids
  (`if (recorded.has(child)) continue`), so children of an already-recorded process (the exact
  check→grandchild shape) were never discovered once the check process itself was recorded. Fixed
  to always traverse; only recording is deduplicated. This is why the phase-2 SIGTERM test had been
  flaky: it passed only when the grandchild was observed in the same window as its parent.

### CD-REV-002 — secret-shaped paths in receipts

- All path-bearing receipt fields are redacted at serialization time in `src/core/verify.ts`:
  `subject.changedFiles[].path`, `findings[].path`, `policy.path`, and
  `checks[].workingDirectory` (schedule.ts). The Markdown report renders from the receipt, so it is
  covered by the same redaction; its existing `code()` escaping additionally neutralizes newlines,
  pipes, and backticks in paths.
- **Internal verification is untouched:** snapshots, the diff manifest/hash, policy evaluation, and
  changed-during-run comparison all keep operating on raw paths; redaction happens only when the
  receipt object is built. A regression test proves a sensitive-path policy still *fires* on a file
  whose name gets redacted (the finding appears, the raw token does not).
- Redaction uses the existing pattern-based `redact()`; ordinary filenames
  (`src/app.ts`, `README.md`) pass through unmodified — asserted by test.

## 2. Regression tests added (`tests/integration/security-remediation.test.ts`, 9 tests)

CD-REV-002: token-shaped filename redacted in JSON + Markdown; ordinary filenames not masked;
policy still fires on redacted-path changes; newline/quote filenames safe in both formats.
CD-REV-001: receipt records cleanup mode; setsid grandchild + `process.exit(0)` leaves no orphan
(the exact review reproduction); double-fork daemon swept; unrelated process never touched;
fallback mode keeps group cleanup, reports `process-group-only` + limitation, kills in-group
children. All pre-existing tests (54) are preserved unchanged; suite total 63.

## 3. Before/after reproduction results

| Scenario | Before (baseline `74b6f65`) | After (`a55bc98`) |
| --- | --- | --- |
| setsid grandchild + `process.exit(0)` | orphan survived 4/4 trials (review H1) | 0 orphans in 5/5 trials (R1) |
| double-fork daemon | survived | swept (R2/R3, test) |
| SIGTERM during check with setsid grandchild | flaky: orphan survived 4/6 trials | 0 orphans in 5/5 trials (R6, test) |
| timeout with setsid grandchild | survived (documented) | swept (R7, probe P7 now empty) |
| verifier SIGKILLed mid-check | check ran unbounded, scratch leaked | supervisor backstop kills check + sweeps at timeout+2s (S3); scratch leak unchanged (documented) |
| unrelated long-lived process | — | survives all of the above (R4 corrected, S1/S2, test) |
| token-shaped filename | raw token in `latest.json` + `latest.md` (review F2) | `[REDACTED]` in both; policy still fires (tests) |
| fallback (`CHECKDOCKET_NO_SUPERVISOR=1`) | n/a | group cleanup works; receipt says `process-group-only` + limitation (R8, test) |

Note on an intermediate false alarm during remediation: a 60 s "hang" and a "killed unrelated
process" were both traced to the test harness, not the tool — Node keeps spawned-child handles
alive, so a check that spawns `sleep 64` without exiting legitimately runs 64 s; the 64 s
"unrelated" sleep had simply reached its own end. Corrected experiments (S1–S5) show the intended
behavior.

## 4. Node version results (clean clones, checksum-verified official binaries)

| Node | Result |
| --- | --- |
| v22.24.0 | 63/63 pass, lint+typecheck clean, supervisor built with cc |
| v24.24.0 | 63/63 pass, lint+typecheck clean, supervisor built with cc |
| v26.15.1 | 63/63 pass, lint+typecheck clean, supervisor built with cc |

Adversarial probe suite re-run on the committed build: P7 (orphan-after-timeout) now empty; P14
(PATH shadowing) still ERROR/blocked; P4/P10 unchanged (documented limitations). No orphaned
experimental processes remained after verification; secret scan over all generated receipts: clean.

## 5. Security limitations that remain

- Fallback mode (non-Linux, no C compiler, `CHECKDOCKET_NO_SUPERVISOR=1`): process-group + 100 ms
  `/proc` tracker only; detached descendants can survive. The receipt says so
  (`runner.processCleanup`) and adds a limitation line.
- The supervisor constrains cleanup *after* the check exits; it is not a sandbox — a running check
  still has full user permissions (filesystem, network, `/proc` reads of the verifier).
- The `/proc` tracker (fallback and defense-in-depth) still samples every 100 ms.
- A SIGKILLed verifier in fallback mode still leaves children to their own limits; the scratch
  directory leak after verifier SIGKILL is unchanged (documented, CD-REV-007 from the review).
- Receipt redaction covers output and paths with pattern matching; unusual encodings can still get
  through (unchanged, documented).
- `prctl(PR_SET_CHILD_SUBREAPER)` support depends on the kernel/host runtime; where it is faked or
  unavailable the supervisor degrades to forwarding+wait (no sweep targets), and the receipt still
  reports `subreaper-supervisor` — hosts with exotic sandboxes should spot-check with the R1-style
  reproduction. (On the development server, a corrected functional probe confirmed real subreaper
  reparenting.)

## 6. Unresolved findings from the independent review

None of the two approved Medium findings remain unresolved. Review items not in scope for phase
3.1 are unchanged: CD-REV-003 (multibyte excerpt), CD-REV-004 (exclude warning coverage),
CD-REV-005 (internal-error UX), CD-REV-006 (config symlink), CD-REV-007 (scratch leak after
verifier SIGKILL — partially mitigated for orphans by the backstop), CD-REV-008..010 (documented).

## 7. Release status

Not published, not pushed, not registered. Awaiting explicit owner approval. No security
certification is claimed; the review's release recommendation (fix CD-REV-001/002 first) is now
satisfied in code and tests, but an independent re-review is still advisable before publication.
