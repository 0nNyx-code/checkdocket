# Reviewer handoff

Everything below is reproducible on a Linux box with Node 22+ and Git. Nothing in this repository
needs network access except `npm ci`.

## 1. What the tool is

A CLI that turns a Git change into a verification receipt (JSON + Markdown). It runs configured
checks only when the user passes `--execute`, and records exactly what ran and what did not.
Internal working name; unpublished. Start with README.md, then docs/architecture.md.
Distribution: the npm tarball ships the compiled CLI (consumers need Node + Git only); the native
subreaper supervisor is compiled on the host on first use and cached (README, "Install from
source"). Independent review findings and their remediation: phase 3.4
(`/workspace/proj/checkdocket-phase-3.4-final-review.md` → `docs/phase-3.5-remediation-report.md`),
phase 3.6 (`/workspace/proj/checkdocket-phase-3.6-final-review.md` → `docs/phase-3.6.1-remediation-report.md`).

## 2. Getting started (5 minutes)

```bash
npm ci
npm run build
node dist/src/cli/main.js --help
npm run check        # lint + typecheck + build + 119 tests (needs Git and python3)
```

Manual smoke test:

```bash
cd /tmp && rm -rf demo && git clone <this-repo> demo && cd demo
node dist/src/cli/main.js verify --base HEAD --execute   # dogfooding: lint + typecheck
node dist/src/cli/main.js report
```

## 3. Architecture (one paragraph)

`src/core/verify.ts` orchestrates: `src/git/inspect.ts` builds the change manifest (committed +
staged + unstaged + untracked vs merge base) and hashes it; `src/config/load.ts` validates YAML
against `schemas/config.v1.schema.json`; `src/policy/evaluate.ts` turns changed-path rules into
findings; `src/checks/schedule.ts` + `src/executor/run.ts` run checks sequentially with bounded
time/output/env and process-group + `/proc` tree cleanup; `src/receipts/verdict.ts` is a pure
function from statuses/findings to verdict; `src/receipts/validate.ts` re-validates the receipt
against `schemas/verification-receipt.v1.schema.json` before it is written or rendered. The CLI
(`src/cli/main.ts`) and reporter (`src/reporters/markdown.ts`) sit on top; a future CI integration
should call `verify()` directly.

## 4. Expected security properties (test these)

1. No verdict better than its evidence: `PASS` requires every required check to have run and passed.
   Missing/skipped/blocked required evidence yields `INCOMPLETE`/`BLOCKED`/`FAIL`, never `PASS`.
2. No execution without `--execute`.
3. No implicit shell: arguments are literal (spawn with `shell: false`). Executables are strictly validated before spawn (ELF class/version/`e_type`/`e_machine` vs. host, or a shebang with a non-empty interpreter); under supervision the check runs via `fexecve` on the descriptor the supervisor validated — `execvp`/`/bin/sh` fallback is not used at all on that path. Unsupervised fallback mode keeps a documented residual race (validation is by path and not atomic with exec; see docs/trust-boundary.md R1-2). A shebang script runs under its shebang interpreter by design — that is explicit, not the hidden fallback.
4. confinement: working directories and relative executables cannot leave the repository.
5. Environment allowlist for children; `passEnv` values redacted in assignments at any length, bare
   values of 6+ characters redacted everywhere.
6. Bounded everything: time, output bytes, config size, changed-file count.
7. Cleanup: process group + Linux `/proc` descendant tracking on timeout and SIGINT/SIGTERM.
8. Receipts: schema-valid, verdict-consistent, path-sanitized, redacted; NOT signed or authenticated.
9. Exit codes: 0 PASS, 1 FAIL, 2 usage/config, 3 INCOMPLETE, 4 BLOCKED, 5 ERROR.

## 5. Known limitations (read before reporting bugs)

README "Limitations", docs/threat-model.md, docs/trust-boundary.md, docs/security-findings.md.
Headlines: no sandbox; checks can read the verifier's `/proc/<pid>/environ` and rewrite receipts;
redaction is pattern-based; git-ignored files invisible; `passEnv` values under 6 characters are not
redacted when printed bare; detached-process tracking has sampling races and is Linux-only; a
SIGKILLed verifier leaves its children to their own time limits.

## 6. Existing adversarial scenarios

- `tests/adversarial/probe.py`: 15 hostile-repo scenarios (traversal, symlink escapes, truncation-
  boundary secrets, env leakage, signals, forgeries, PATH shadowing, nested repos). Run:
  `NODEBIN=$(command -v node) python3 tests/adversarial/probe.py`.
- `tests/integration/cli.test.ts`: 30+ end-to-end cases including stale-bytecode false PASS,
  detached grandchildren, forged receipts, hidden paths, local excludes.
- `tests/integration/cache-security.test.ts`: 14 cases for the on-demand supervisor cache tier
  (phase 3.6.1): read-only/non-creatable cache dirs, directories at the entry path, symlinked and
  corrupt entries, 0777/0666 entries, group-writable cache dirs, umask 000, six concurrent
  first-use builds, missing compiler, interrupted compilation, stale-tmp sweep.
- The probe found the two issues fixed in commit cc618f5 (PATH shadowing, info/exclude silence);
  see docs/security-findings.md for the full table with reproductions.

## 7. Suggested review focus (highest value first)

1. Verdict logic (`src/receipts/verdict.ts`) and anything that could yield PASS without evidence.
2. The Git change manifest (`src/git/inspect.ts`): can a change hide from it beyond documented
   ignore mechanisms?
3. Executor bounds and cleanup (`src/executor/`), especially the `/proc` tracker races and the
   supervisor cache tier (`supervisorMode.ts`): permission/ownership validation, atomicity of
   install, and fallback honesty.
4. Redaction completeness (`src/utils/redact.ts`) at truncation boundaries.
5. Config validation escapes (`src/config/load.ts`, schema).

## 8. Ground rules for the review

Do not run `--execute` against repositories you do not control on a machine with secrets. This tool
has no sandbox by design. Report findings as: reproduction, actual output, expected property broken.
