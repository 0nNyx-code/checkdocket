# Contributing

Thanks for your interest in improving checkdocket. This document covers setup,
the rules changes must follow, and how work gets reviewed. By participating you
agree to uphold the [Code of Conduct](CODE_OF_CONDUCT.md); security reports go
through [SECURITY.md](SECURITY.md), not public issues.

## Setup

```bash
npm ci
npm run check     # lint/format, typecheck, build, tests
```

Tests need Git and Python 3. They create temporary repositories and remove
them. `npm run format` applies Biome fixes.

Supported and tested runtimes: **Node.js 22, 24 and 26** (CI runs the full
matrix). The package declares `engines.node >= 22`. Tests also exercise the
native supervisor build (`cc`/`gcc`/`clang` must be available for the
supervisor-related tests; without a compiler the suite's supervisor tests are
skipped and the fallback path is tested instead).

## Layout

| Path | Contents |
| --- | --- |
| `src/core/verify.ts` | The run: inspect, evaluate, execute, write the receipt |
| `src/receipts/` | Types, verdict rules, validation |
| `src/git`, `src/config`, `src/policy` | Subject, configuration, changed-path rules |
| `src/checks`, `src/executor` | Scheduling, process control |
| `src/reporters`, `src/commands`, `src/cli` | Rendering and the command line |
| `tests/integration/` | End-to-end suite (Node's test runner) |
| `tests/adversarial/probe.py` | 15 hostile-repository scenarios (needs `python3`) |
| `docs/` | Architecture, trust boundary, receipt format, findings, reports |

## Code style

TypeScript strict mode, formatted and linted by Biome. Keep runtime
dependencies minimal (currently `ajv` and `yaml`).

## Rules for changes

- Write the failing test first.
- Nothing may turn missing evidence into `PASS`. Changes to `verdict.ts`,
  exit codes or a schema need tests and documentation.
- The receipt schema is a public interface. Breaking changes need a new
  `schemaVersion`.
- Never add shell execution, network calls or telemetry.
- **Documentation must match the implementation.** Test counts, version
  claims, and security properties in README/docs are part of the change;
  update them in the same commit. Never claim security certification.
- **Unresolved security findings stay documented.** Do not silently close a
  finding from `docs/security-findings.md` or a review report; either fix it
  with evidence or keep it listed with its status.

## Adding checks

A check is configuration, not code: add an entry under `verification.checks`
with an `executable` and `args`. A new built-in policy rule goes in
`src/policy/`, returns `Finding`s with a stable `ruleId`, and gets listed in
`docs/receipt-format.md`.

## Testing expectations

- `npm run check` must pass (it is also the CI gate, on Node 22/24/26).
- Behavior changes need a regression test that fails before the change.
- Packaging changes need a real `npm pack` → fresh-prefix install →
  `verify --execute` run (a `--dry-run` alone is not accepted evidence; the
  phase-3.4 review found the old dry-run-only validation insufficient).
- Supervisor/cache changes: run the cache-security suite and, when touching
  execution, the adversarial probe suite:
  `NODEBIN=$(command -v node) python3 tests/adversarial/probe.py`.
- CI workflows: validate with `actionlint` before pushing; every action must
  stay pinned to a full commit SHA (compare with `.github/workflows/ci.yml`).

## Pull requests

Use the pull-request template. Keep PRs focused; separate refactors from
behavior changes. A PR that touches security-sensitive areas (executor,
redaction, receipt validation, trust-boundary docs) must describe its security
reasoning in the template's section for it.

## Releases (maintainers)

Releases are tag-driven (`v*`) via `.github/workflows/release.yml`: build →
checksums → GitHub release → (optional) npm Trusted Publishing with provenance.
npm publishing is **gated** on the repository variable `NPM_PUBLISH=true`
(Settings → Variables → Actions), and only after the npm trusted publisher is
configured for this repository + workflow — otherwise leave the variable unset
and the release still ships a green tarball + checksums. Update `CHANGELOG.md`
and the version in `package.json` in the release commit; do not backdate or
invent entries.

## Community files

- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Contributor Covenant 2.1.
- [SECURITY.md](SECURITY.md) — vulnerability reporting (no public channel yet;
  owner steps included).
- [SUPPORT.md](SUPPORT.md) — where to get help (repository not public yet).
- [CHANGELOG.md](CHANGELOG.md) — keep-a-changelog format.
