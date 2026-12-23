# checkdocket

Turn a software change into a reviewable verification receipt.

> `checkdocket` is an **internal working name**. Nothing has been published or registered. Status: early alpha (0.1.0).

"All tests pass" is a claim. checkdocket records what was examined (base, head, diff hash, changed files), which configured checks actually ran, how each one ended, and what is still unknown, as JSON plus a Markdown report. It works the same whether a person or a coding agent wrote the change, calls no AI model, and sends nothing over the network itself.

## What it is not

- Not proof that a change is correct, secure or safe to merge.
- Not a sandbox. With `--execute`, configured commands run with your permissions.
- Not a test runner, static analyser, coding agent or hosted service.
- Not a novel idea: several tools do something similar. See [docs/competitive-landscape.md](docs/competitive-landscape.md).

## Install from source

Needs Node.js 22 or newer, Git, and Linux (macOS is untested; Windows is unsupported).

```bash
git clone <path-or-url-of-this-repository> checkdocket
cd checkdocket
npm ci
npm run build
npm link            # optional: puts `checkdocket` on your PATH
```

Without `npm link`, use `node /path/to/checkdocket/dist/src/cli/main.js`.

**Distribution strategy: build from source on the target host.** The native supervisor (`dist/supervisor/cd-supervisor`) is compiled by `npm run build` on whatever machine runs it, so it always matches that host's architecture and libc; no prebuilt binaries are shipped. The package is `private: true` and not published. An explicit `files` field and a `prepare` script (`npm run build`) are configured so a future `npm install <git-url>` would build on the consumer's host; note that `npm ci` runs `prepare` only on newer npm versions (npm 11 ran it, npm 10.9 did not during testing), so the documented flow above uses an explicit `npm run build` and CI uses `npm ci --ignore-scripts` plus a build step. `npm pack --dry-run` produces a source-only tarball plus npm's always-included `bin` entry file (no compiled supervisor); verify packaging changes with dry-runs only.

## Quick start

In the Git repository you want to verify:

```bash
checkdocket init                    # writes .checkdocket.yml
checkdocket config validate         # parses only, runs nothing
git add .checkdocket.yml
checkdocket verify                  # inspects the change, runs nothing: INCOMPLETE
checkdocket verify --execute        # runs the configured checks
checkdocket report                  # renders the latest receipt
```

`verify` compares the merge base of `origin/main` (change with `--base <ref>`) and `HEAD`, plus staged, unstaged and untracked files. Receipts go to `.checkdocket/runs/`, which ignores itself in Git.

Add generated files (`coverage/`, `__pycache__/`, build output) to `.gitignore`. If checks change the set of files being verified, the result is `INCOMPLETE`.

## Configuration

```yaml
schemaVersion: 1
project:
  name: example-project
verification:
  defaultBase: origin/main
  maxRunSeconds: 900          # whole run, max 7200
  maxOutputBytes: 200000      # excerpt per stream, max 1048576
  retainFullLogs: false       # true: redacted logs in .checkdocket/runs/ (10 MiB cap per stream)
  checks:
    - id: unit-tests
      name: Unit tests
      executable: npm         # a program; ELF or shebang only (no implicit shell)
      args: ["test"]
      workingDirectory: "."
      required: true
      timeoutSeconds: 300     # max 3600
      passEnv: []             # extra environment variables to hand to this check
changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail           # or: warn
```

Unknown fields are errors. Schema: [schemas/config.v1.schema.json](schemas/config.v1.schema.json).

**The config is executable policy.** A change can edit it to weaken its own checks. checkdocket reports that as a `policy.config-changed` warning, which does not change the verdict. To enforce the checks that existed before the change:

```bash
checkdocket verify --base origin/main --config-from base --execute
```

This pins the *config*, not the test files or scripts it calls.

**Execution contract.** With `--execute`, checkdocket spawns each check with `shell: false` and a literal argument array; metacharacters in arguments are never interpreted by a shell. Before spawning, the executable file is format-checked: ELF binaries and scripts with an explicit `#!` shebang are accepted; any other executable file is `BLOCKED` (exit 4). The check exists because glibc's `execvp` — which Node inherits — silently runs a format-less executable through `/bin/sh` when the kernel rejects it with `ENOEXEC`; checkdocket refuses to rely on that hidden fallback. Note precisely: a *shebang* script is executed by the interpreter named in its shebang (commonly a shell) — that is explicit, intended behavior; what is refused is the implicit fallback for files with no recognized format. The same validation applies to the supervisor binary.

Checks receive only `PATH`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TERM`, `CI`, `NO_COLOR` and what `passEnv` names. `HOME` and `TMPDIR` point to a fresh temporary directory (add `HOME` to `passEnv` if a toolchain needs yours), and `PYTHONPYCACHEPREFIX` points there too so stale bytecode is not reused.

## Verdicts and exit codes

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `PASS` | 0 | Every required check ran and passed, and no policy rule failed |
| `FAIL` | 1 | A required check failed or timed out, or a policy rule failed |
| (usage) | 2 | Bad arguments, config, base ref or receipt; no verdict |
| `INCOMPLETE` | 3 | Required evidence is missing: not executed, skipped, could not start, tree changed, no required check |
| `BLOCKED` | 4 | A safety boundary stopped a required check |
| `ERROR` | 5 | The verifier could not produce a trustworthy result |

Precedence is `ERROR` > `FAIL` > `BLOCKED` > `INCOMPLETE` > `PASS`. `report` exits 0 when it renders a receipt, whatever the verdict in it, so gate CI on `verify`.

## Sample report

From `examples/node-fixture` after changing `a + b` to `a - b` (abridged):

```text
# Verification receipt: FAIL

0 of 1 configured checks passed.
A verdict is about these checks only. It is not a claim that the change is correct or secure.

| Status | Check        | Required | Command             | Exit | Duration | Reason        |
| FAIL   | `unit-tests` | yes      | `["node","--test"]` | 1    | 96 ms    | `exit code 1` |
```

The receipt format is described in [docs/receipt-format.md](docs/receipt-format.md).

## Limitations

- No sandbox and no network isolation. A check can read your files and the verifier's own environment (via `/proc` on Linux), and can tamper with receipts. Do not run untrusted code on a machine that holds secrets.
- Receipts are unsigned. `report` rejects malformed or self-contradictory receipts but cannot detect a consistent forgery.
- Redaction is pattern-based and can miss secrets.
- Git-ignored files and submodule contents are not hashed.
- A file changed and then restored during the run is not noticed.
- Process cleanup: on Linux, when the supervisor binary passes a runtime subreaper probe, each check runs under a small subreaper supervisor that sweeps orphaned descendants after the check exits, handles SIGTERM/SIGINT/SIGHUP/SIGQUIT, and enforces a backstop timeout (exit 124) if the verifier dies. Elsewhere — no compiler, non-Linux, `CHECKDOCKET_NO_SUPERVISOR=1`, a failed format check, or a failed runtime probe — cleanup is process-group + `/proc` tracker only and detached descendants can survive. The receipt's `runner.processCleanup` and limitation line say which mode ran and why. If a check kills the supervisor mid-run, the receipt records a `run.supervisor-killed` finding (verdict never PASS): a check can always defeat same-user cleanup by killing it — that is inside the no-sandbox boundary, not something the supervisor can defend against. See [docs/trust-boundary.md](docs/trust-boundary.md).
- No GitHub Action or agent adapters yet: see [ROADMAP.md](ROADMAP.md).

Details: [docs/threat-model.md](docs/threat-model.md) and [docs/trust-boundary.md](docs/trust-boundary.md). Reviewers: start with [docs/reviewer-handoff.md](docs/reviewer-handoff.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
