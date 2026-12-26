# Architecture

## Flow

```
CLI -> core/verify
         git/inspect        base, merge base, head, change manifest
         config/load        YAML -> JSON Schema -> extra path checks
         policy/evaluate    changed-path rules -> findings
         policy/testIntegrity  both versions of changed test files -> findings
         checks/schedule    one at a time -> executor/run -> evidence/testCounts
         git/inspect        again: did the subject change?
         receipts/verdict   pure function of check statuses and findings
         receipts/validate  schema + verdict consistency
         reporters/markdown (also card, pr, html)
CLI -> core/freshness       latest receipt + state file vs. a new snapshot; runs nothing
CLI -> commands/hook        end-of-turn question of a coding agent, built on freshness
```

The core does not depend on the CLI, so a CI integration can call `verify()` directly.

## Subject and diff hash

The change is everything that differs from `merge-base(base, HEAD)`: commits, index, working tree and untracked non-ignored files. `diffSha256` is the SHA-256 of a sorted manifest `[path, committed mode:blob, index mode:blob, working-tree content hash]` plus the merge base. It identifies the examined state; it is not the hash of a textual patch. Taking the union means a file committed and then deleted locally is still reported.

## Decisions

- TypeScript on Node.js, two runtime dependencies (`yaml`, `ajv`), Node's test runner, Biome.
- No database: one JSON file per run.
- Checks run sequentially. The development server has 2 CPUs.
- Warnings never change the verdict; `incomplete`, `fail` and `error` findings do.

## Environment (recorded 2026-12-22)

Debian 13, x86_64, 2 CPUs, 3.8 GiB RAM (about 2.5 GiB available), 13 GiB free disk, no swap. Node 26.15.1, npm 12.2.2, Git 2.47.3, Python 3.14.9. Nothing was installed system-wide; dependencies are project-local and pinned by `package-lock.json`.

Minimum supported Node.js is 22. See [implementation-status.md](implementation-status.md) for the versions actually tested.
