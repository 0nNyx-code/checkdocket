# Receipt format v1

Schema: [`schemas/verification-receipt.v1.schema.json`](../schemas/verification-receipt.v1.schema.json). No additional properties are allowed.

| Field | Content |
| --- | --- |
| `tool` | name, version |
| `run` | id, `startedAt`, `durationMs`, `executionRequested`, `verdict` |
| `subject` | repository, `baseRef`, `baseCommit`, `mergeBase`, `headCommit`, `dirty`, `diffSha256`, `changedFiles[{path,status}]` |
| `policy` | config path, `source` (`worktree` or `base`), SHA-256 |
| `runner` | OS, architecture, Node version of the verifier; `processCleanup`: `subreaper-supervisor` or `process-group-only`, decided once per process from the supervisor's presence (packaged, or compiled on demand from the packaged source and cached), strict ELF validation, cache location/entry permission-and-ownership validation (phase 3.6.1: unsafe or unusable cache locations/entries degrade to `process-group-only` with an honest, path-redacted reason instead of aborting the run), and a runtime behavior probe (optional for older receipts) |
| `checks[]` | id, name, required, status, executable, args, working directory, start, duration, exit code, signal, `stdout`/`stderr`, reason, log files; `tests` (`runner`, `passed`, `failed`, `skipped`) when the output of a known test runner was recognised and not truncated |
| `findings[]` | `ruleId`, `severity`, message, optional path |
| `limitations[]` | what the receipt does not cover |

`stdout` and `stderr` are `null` if nothing ran, else `{excerpt, bytes, truncated, sha256}`. `bytes` and `sha256` describe the whole raw stream; the excerpt is redacted, with control sequences removed.

Check status: `PASS`, `FAIL`, `TIMEOUT`, `BLOCKED`, `SKIPPED`, `ERROR`.

Exit codes and signals: under supervision a signalled command exits as `128+N` (the shell
convention), and the receipt decodes that range back into a `signal` name. The single exit-code
channel cannot distinguish a command that was signalled from one that voluntarily exited with
`128+N` (e.g. `exit 137` is recorded as `signal: "SIGKILL"`) — the same ambiguity shells have
(phase 3.4 review R2-1). Unsupervised runs report the real signal directly, so there the two cases
are distinguishable. Supervisor-specific exit codes: `124` backstop timeout, `126` found but not
executable (format refused, or a shebang interpreter missing), `127` not found, `2` usage, `70`
internal.

## Findings

| ruleId | severity |
| --- | --- |
| `policy.sensitive-path` | `fail` or `warning` (`onSensitive`) |
| `policy.config-changed` | `warning` |
| `tests.file-deleted`, `tests.removed`, `tests.skipped`, `tests.focused`, `tests.assertions-removed`, `tests.bypass-added` | `warning` or `fail` (`onTestWeakening`) |
| `check.no-tests-ran` | `incomplete` (`warning` for an optional check): exit code 0, but the runner reported no executed test |
| `check.hidden-failures` | `incomplete` (`warning` for an optional check): exit code 0, but the output reports failures |
| `subject.hidden-paths` | `incomplete` |
| `subject.local-exclude` | `warning` |
| `subject.changed-during-run` | `incomplete` |
| `subject.recheck-failed` | `error` |
| `run.interrupted` | `incomplete` — the message names the initiating signal (e.g. "interrupted by SIGINT") when known |
| `run.supervisor-killed` | `incomplete` — the supervisor died by a signal; its sweep/backstop never ran, so descendant cleanup cannot be established |

## Validation

`report` accepts a receipt only if it matches the schema and `verdict` equals what the verdict rules derive from `checks` and `findings`. This is consistency, not authenticity: receipts are unsigned.

`status` additionally needs `latest.state.json`, written next to the receipt with mode 0600. It holds content hashes of the changed files and the hash of the receipt. It stays out of the receipt on purpose: a hash of a small secret file can be guessed, and receipts get shared. Anyone who can edit both files can fake a `FRESH` result.

Timestamps, run ids and durations differ between runs; receipts are not byte-reproducible.
