# Implementation status (2026-12-22)

All work below was done on the server at /workspace/proj/checkdocket. Nothing was published or pushed.

| Milestone | Status | Notes |
| --- | --- | --- |
| 0 environment + name audit | DONE | Debian 13, Node 26.15.1. "PatchProof" taken in-category; internal name `checkdocket` (no collisions found on GitHub/npm/PyPI/DNS on 2026-12-22). docs/competitive-landscape.md |
| 1 CLI core | DONE | init / config validate / verify / report; versioned config schema; receipts validated against schemas/verification-receipt.v1.schema.json; exit codes 0-5 tested |
| 2 tests and fixtures | DONE | 52 tests (unit + integration), node-fixture and python-fixture, all 15 brief cases plus adversarial regressions |
| 3 docs and release readiness | DONE (unpublished) | README, CONTRIBUTING, SECURITY (no reporting channel yet: project unpublished), CoC (Contributor Covenant 2.1, contact placeholder resolved in text), Apache-2.0, CI workflow (Node 22/24/26) |
| Adversarial review | DONE (self-run) | The delegated reviewer could not run (provider billing limit). A 15-scenario probe suite was run directly; see docs/security-findings.md |

## Verification commands actually run

- `npm run check` (biome ci, tsc --noEmit, build, node --test): pass
- Clean clones, official Node binaries (checksum-verified): 22.24.0, 24.24.0 and 26.15.1: 52/52 pass each
- `npm audit`: 0 vulnerabilities
- Dogfood: `verify --execute` on this repository: PASS (lint, typecheck)

## Known limitations (not TODOs, design decisions)

See README "Limitations" and docs/threat-model.md. Biggest ones: no sandbox under --execute, unsigned receipts, pattern-based redaction, ignored files invisible, detached processes can survive timeouts.
