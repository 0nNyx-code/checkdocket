# Receipt format v1

Schema: [`schemas/verification-receipt.v1.schema.json`](../schemas/verification-receipt.v1.schema.json). No additional properties are allowed.

| Field | Content |
| --- | --- |
| `tool` | name, version |
| `run` | id, `startedAt`, `durationMs`, `executionRequested`, `verdict` |
| `subject` | repository, `baseRef`, `baseCommit`, `mergeBase`, `headCommit`, `dirty`, `diffSha256`, `changedFiles[{path,status}]` |
| `policy` | config path, `source` (`worktree` or `base`), SHA-256 |
| `runner` | OS, architecture, Node version of the verifier; `processCleanup`: `subreaper-supervisor` or `process-group-only`, decided once per process from the binary's presence, ELF format, and a runtime subreaper probe (optional for older receipts) |
| `checks[]` | id, name, required, status, executable, args, working directory, start, duration, exit code, signal, `stdout`/`stderr`, reason, log files |
| `findings[]` | `ruleId`, `severity`, message, optional path |
| `limitations[]` | what the receipt does not cover |

`stdout` and `stderr` are `null` if nothing ran, else `{excerpt, bytes, truncated, sha256}`. `bytes` and `sha256` describe the whole raw stream; the excerpt is redacted, with control sequences removed.

Check status: `PASS`, `FAIL`, `TIMEOUT`, `BLOCKED`, `SKIPPED`, `ERROR`.

## Findings

| ruleId | severity |
| --- | --- |
| `policy.sensitive-path` | `fail` or `warning` (`onSensitive`) |
| `policy.config-changed` | `warning` |
| `subject.hidden-paths` | `incomplete` |
| `subject.local-exclude` | `warning` |
| `subject.changed-during-run` | `incomplete` |
| `subject.recheck-failed` | `error` |
| `run.interrupted` | `incomplete` |
| `run.supervisor-killed` | `incomplete` — the supervisor died by a signal; its sweep/backstop never ran, so descendant cleanup cannot be established |

## Validation

`report` accepts a receipt only if it matches the schema and `verdict` equals what the verdict rules derive from `checks` and `findings`. This is consistency, not authenticity: receipts are unsigned.

Timestamps, run ids and durations differ between runs; receipts are not byte-reproducible.
