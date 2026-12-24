## What this PR does

<!-- One or two sentences. What changes, and why. -->

## Type of change

- [ ] Bug fix (non-breaking change that fixes an issue)
- [ ] New feature / new check type (non-breaking)
- [ ] Breaking change (receipt schema, verdict rules, exit codes, CLI surface)
- [ ] Documentation only
- [ ] Tests / CI / infrastructure

## Checklist (required before review)

- [ ] `npm run check` passes locally (lint, typecheck, build, full test suite).
- [ ] Tests were added or updated for any behavior change. A new rule, verdict
      path, exit code, or schema change needs a test **and** documentation.
- [ ] No missing evidence can ever turn into `PASS`. If you touched
      `src/receipts/verdict.ts`, exit codes, or `schemas/`, say so here and in
      the description.
- [ ] Documentation matches the implementation (README, docs/, counts, claims).
- [ ] No shell execution, network calls, or telemetry added (project rules —
      see CONTRIBUTING.md).
- [ ] Runtime dependencies were not added (or the addition is justified here;
      the project currently keeps `ajv` and `yaml` only).
- [ ] If the receipt schema changed: `schemaVersion` was bumped and the change
      is documented in docs/receipt-format.md and CHANGELOG.md.

## Security-sensitive areas

<!-- If this PR touches src/executor/, src/checks/schedule.ts, redaction,
     receipt validation, or anything in docs/trust-boundary.md or
     docs/threat-model.md, describe the security reasoning here. Unresolved
     security findings must stay documented — do not silently close them. -->

## How to test

<!-- Exact commands, including any fixture repository setup. -->
