# Contributing

## Setup

```bash
npm ci
npm run check     # lint/format, typecheck, build, tests
```

Tests need Git and Python 3. They create temporary repositories and remove them. `npm run format` applies Biome fixes.

## Layout

| Path | Contents |
| --- | --- |
| `src/core/verify.ts` | The run: inspect, evaluate, execute, write the receipt |
| `src/receipts/` | Types, verdict rules, validation |
| `src/git`, `src/config`, `src/policy` | Subject, configuration, changed-path rules |
| `src/checks`, `src/executor` | Scheduling, process control |
| `src/reporters`, `src/commands`, `src/cli` | Rendering and the command line |

## Code style

TypeScript strict mode, formatted and linted by Biome. Keep runtime dependencies minimal (currently `ajv` and `yaml`).

## Rules for changes

- Write the failing test first.
- Nothing may turn missing evidence into `PASS`. Changes to `verdict.ts`, exit codes or a schema need tests and documentation.
- The receipt schema is a public interface. Breaking changes need a new `schemaVersion`.
- Never add shell execution, network calls or telemetry.

## Adding checks

A check is configuration, not code: add an entry under `verification.checks` with an `executable` and `args`. A new built-in policy rule goes in `src/policy/`, returns `Finding`s with a stable `ruleId`, and gets listed in `docs/receipt-format.md`.
