# AGENTS.md

Guidance for AI coding agents (and humans) working on this repository.
Complements [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md); it does not replace them.

## Commands

- Install: `npm ci`
- Build: `npm run build` (TypeScript compile + native supervisor build)
- Full gate (what CI runs): `npm run check` — lint + typecheck + build + tests
- All tests: `npm test` (builds first, then `node --test` over `dist/tests`)
- One test file: `node --test dist/tests/integration/phase-3-3.test.js` (build first)
- Lint / format: `npm run lint` / `npm run format` (Biome)
- Dogfood the tool on itself: `node dist/src/cli/main.js verify --base <ref> --execute`
  (the repository verifies itself; config in `.checkdocket.yml`)

## Layout

- `src/` — TypeScript source: `cli/`, `core/verify.ts` (pipeline),
  `core/freshness.ts` (`status`), `evidence/` (test counts), `executor/`
  (supervisor mode + `supervisor.c`), `receipts/`, `checks/`, `policy/`, `git/`,
  `config/`, `reporters/`, `utils/`, `commands/`
- `tests/` — `unit/`, `integration/` (spawn real processes), `adversarial/`
- `schemas/` — verification-receipt JSON Schema
- `docs/` — architecture, threat model, remediation reports, troubleshooting
- `scripts/build-supervisor.mjs` — compiles `src/executor/supervisor.c`

## Invariants (do not break)

- Receipts are schema-validated; the verdict is a pure function of check
  statuses plus findings.
- Configured checks run with `shell: false`, an env allowlist, and
  time/output limits.
- The supervisor is a subreaper; where subreaper support is unavailable the
  CLI degrades to process-group cleanup and the receipt says why.
- The core never touches the network.

## Gotchas

- `evidence/testCounts.ts` and `policy/testIntegrity.ts` prefer missing a case to
  a false accusation. New patterns need a sample of real output in the tests.
- Tests run against `dist/`, never `src/` — rebuild after changing TypeScript.
- Integration tests spawn real processes and probe with `pgrep -f`: build
  marker strings at runtime and anchor patterns, or they can false-match
  unrelated processes on the host (this has bitten this repo twice).
- `npm test` takes ~90 s; do not loop it casually.
- Linux is the fully supported platform for the native supervisor; the macOS
  and Windows paths are untested.

## Before opening a PR

`npm run check` must pass clean. Lint *infos* are acceptable; errors are not.