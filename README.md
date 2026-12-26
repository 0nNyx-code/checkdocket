<p align="center">
  <img src="assets/logo.jpg" alt="checkdocket — turn a software change into a reviewable verification receipt" width="800">
</p>

<p align="center">
  <a href="https://github.com/0nNyx-code/checkdocket/actions/workflows/ci.yml"><img src="https://github.com/0nNyx-code/checkdocket/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/0nNyx-code/checkdocket/releases"><img src="https://img.shields.io/github/v/release/0nNyx-code/checkdocket" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/0nNyx-code/checkdocket" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-brightgreen" alt="Node ≥ 22">
</p>

**Your agent says "all tests pass". Did they run, on this code, unweakened?**

checkdocket runs your project's own checks and leaves a receipt: what changed, which checks ran, how many tests they ran, and what is still unknown. It works the same whether a person or a coding agent wrote the change, calls no AI model, and sends nothing over the network itself.

<p align="center"><img src="assets/terminal-card.png" alt="A checkdocket receipt in the terminal. The test command exited 0 but ran no tests, a skip marker was added, and the verdict is INCOMPLETE." width="720"></p>

Every command in that picture exited 0. The verdict is still not `PASS`, because no test ran.

| What goes wrong | What you see |
| --- | --- |
| Tests passed, then the code was edited | `checkdocket status` says `STALE` and names the files |
| The test command matched nothing and exited 0 | `NO TESTS`, verdict `INCOMPLETE` |
| A pipe hid the failing exit code | `DOUBTFUL`, verdict `INCOMPLETE` |
| A test was deleted, skipped, focused or lost its assertions | a `tests.*` finding with the file |
| `\|\| true` or `--passWithNoTests` slipped in | `tests.bypass-added` |

Where these come from, with sources: [docs/real-world-problems.md](docs/real-world-problems.md).

## Start in a minute

Needs **Node.js 22+** and **Git**; tested on **Linux** (see [platforms](#platform-compatibility)).

```bash
git clone https://github.com/0nNyx-code/checkdocket.git && cd checkdocket
npm ci && npm run build && npm link
```

Then, in your own repository:

```bash
checkdocket init                # finds your test, lint and typecheck commands
checkdocket verify --execute    # runs them and writes the receipt
checkdocket status              # later: is that receipt still true?
```

`init` recognises npm, pnpm, yarn and bun scripts, pytest and unittest (uv, Poetry, virtualenv), Go, Cargo and `make test`. It only writes `.checkdocket.yml`; read it before using `--execute`.

### Pick what fits

| You want | Use |
| --- | --- |
| Keep Claude Code or Codex honest | `checkdocket init --agent claude` (or `codex`): [docs/agents.md](docs/agents.md) |
| Gate pull requests | `uses: 0nNyx-code/checkdocket@main`: [docs/github-action.md](docs/github-action.md) |
| A summary to paste into a pull request | `checkdocket report --format pr` |
| A page to share or archive | `checkdocket report --format html > receipt.html` |
| Scripts | `verify --format json`, `status --format json`, [exit codes](#verdicts-and-exit-codes) |

<p align="center"><img src="assets/receipt-html.png" alt="The same receipt as a self-contained HTML page" width="620"></p>

The green picture is a fingerprint of the diff, drawn the way OpenSSH draws key fingerprints. Two receipts with the same picture describe the same change. It identifies; it does not sign.

> **Status:** early alpha. The npm package is not published; install from source as above. Video of 0.2.0, before the terminal card existed: [25.6 s launch film](https://github.com/0nNyx-code/checkdocket/releases/download/v0.2.0/checkdocket-launch.mp4), [GIF](assets/demo.gif).

## What it is not

- Not proof that a change is correct, secure, or safe to merge.
- Not a sandbox. With `--execute`, configured commands run with your permissions.
- Not a test runner, static analyser, coding agent, or hosted service.
- Not a novel idea: several tools do something similar. See [docs/competitive-landscape.md](docs/competitive-landscape.md).

## How it works

```
checkdocket verify --execute
  │
  ├─ git/inspect ─── base, merge base, head, change manifest (diffSha256)
  ├─ config/load ─── .checkdocket.yml → JSON Schema → path checks
  ├─ policy/evaluate ─ changed-path rules → findings
  ├─ policy/testIntegrity ─ deleted, skipped or gutted tests → findings
  ├─ checks/schedule ─ one at a time → executor/run
  │     │                (Linux: subreaper supervisor → fexecve, no shell fallback;
  │     │                 else: process-group + /proc tracker fallback)
  │     ├─ each check: spawn with shell:false, env allowlist, time/output limits
  │     └─ evidence/testCounts ─ did any test run?
  ├─ git/inspect ─── did the subject change during the run?
  ├─ receipts/verdict ─ pure function of check statuses + findings
  ├─ receipts/validate ─ schema + verdict-consistency check
  └─ reporters/markdown ─ .checkdocket/runs/<id>.json + .md
```

The core does not depend on the CLI, so a CI integration can call `verify()` directly. Details: [docs/architecture.md](docs/architecture.md).

## Install details

macOS is untested. Windows is unsupported for the native supervisor; the CLI itself is untested there.

```bash
git clone https://github.com/0nNyx-code/checkdocket.git checkdocket
cd checkdocket
npm ci
npm run build
npm link            # optional: puts `checkdocket` on your PATH
```

Without `npm link`, use `node /path/to/checkdocket/dist/src/cli/main.js`.

### Distribution model

The npm tarball ships the compiled CLI (`dist/`), schemas, and the C source for the native supervisor — a consumer needs Node.js ≥22 and Git only, never TypeScript. The package is `private: true` and not published; the flow above (clone + `npm ci` + `npm run build`) remains the primary supported install.

**Native supervisor:** the subreaper supervisor (`dist/supervisor/cd-supervisor`) is architecture- and libc-specific, so **no prebuilt binary ships**. On first run the CLI compiles one from the packaged `src/executor/supervisor.c` with `cc`/`gcc`/`clang` and caches it under `~/.cache/checkdocket/` (override with `CHECKDOCKET_CACHE_DIR`). This is a runtime build, not an npm lifecycle script, so it works on npm 10, 11, and 12 alike. Hosts without a C compiler degrade honestly to process-group-only cleanup (the receipt says why).

**Cache security (phase 3.6.1):** directories checkdocket creates are `0700`; compiled supervisor binaries are explicitly `0755` regardless of umask. Cache locations or entries that are group/other-writable, foreign-owned, symlinked, or otherwise unsafe are refused (or safely rebuilt) — never silently accepted. An unusable cache degrades to an honest `process-group-only` fallback with a receipt instead of aborting the run. `CHECKDOCKET_CACHE_DIR` should be absolute and outside the repository being verified (a relative value resolves against the cwd; a cache write inside the repo trips `subject.changed-during-run`). These are POSIX checks against other local users and misconfiguration — not protection against a same-user attacker, and not an authenticity guarantee for the compiled binary (the behavior probe confirms it *works*, not where it came from).

Verified end-to-end: pack → install the tarball into a fresh prefix on npm 10.9.11 / 11.21.3 / 12.2.2 → `checkdocket --version` → a real `verify --execute` run, with and without a compiler on `PATH`.

## Everyday commands

```bash
checkdocket init                    # detects the project, writes .checkdocket.yml
checkdocket config validate         # parses only, runs nothing
git add .checkdocket.yml
checkdocket verify                  # inspects the change, runs nothing: INCOMPLETE
checkdocket verify --execute        # runs the configured checks
checkdocket status                  # FRESH, STALE, NONE or ALTERED
checkdocket report                  # full report of the latest receipt (Markdown)
```

`verify` compares the merge base of `origin/main` (change with `--base <ref>`) and `HEAD`, plus staged, unstaged, and untracked files. Receipts go to `.checkdocket/runs/`, which ignores itself in Git.

In a terminal, `verify` and `status` draw the card. Piped, they print plain lines, so scripts keep working; `--format card|plain|json` decides explicitly. `NO_COLOR` and `FORCE_COLOR` are honoured, and a non-UTF-8 locale gets plain ASCII.

`status` compares file contents, so committing the change you verified keeps the receipt `FRESH`; editing one byte makes it `STALE`.

Add generated files (`coverage/`, `__pycache__/`, build output) to `.gitignore`. If checks change the set of files being verified, the result is `INCOMPLETE`.

### Plain output (disposable demo repo)

```text
$ checkdocket init
Created .checkdocket.yml
  unit-tests: npm run test   (from package.json "test")
  compared with: origin/main
Review it before using --execute.
Next: checkdocket verify --execute

$ checkdocket config validate
Valid: .checkdocket.yml

$ checkdocket verify          # no --execute → nothing runs
SKIPPED  unit-tests - execution not requested (no --execute)
Verdict: INCOMPLETE
Receipt: .checkdocket/runs/20261224T092607104Z-694080c6.json

$ checkdocket verify --execute  # after breaking add(2,3)
FAIL     unit-tests - exit code 1
Verdict: FAIL
Receipt: .checkdocket/runs/20261224T092607479Z-a4efedfa.json

$ checkdocket report
# Verification receipt: FAIL

0 of 1 configured checks passed.
A verdict is about these checks only. It is not a claim that the change is correct or secure.

| Status | Check        | Required | Command             | Exit | Tests            | Duration | Reason        |
| FAIL   | `unit-tests` | yes      | `["node","--test"]` | 1    | 1 test, 1 failed | 206 ms   | `exit code 1` |
```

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
      executable: npm         # a program; strictly validated ELF or shebang only (no implicit shell)
      args: ["test"]
      workingDirectory: "."
      required: true
      timeoutSeconds: 300     # max 3600
      passEnv: []             # extra environment variables to hand to this check
      allowNoTests: false     # true: a run of zero tests is fine for this check
changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail           # or: warn
  onTestWeakening: warn       # deleted, skipped or gutted tests; or: fail, off
```

Unknown fields are errors. Schema: [schemas/config.v1.schema.json](schemas/config.v1.schema.json). Working examples: [examples/node-fixture](examples/node-fixture), [examples/python-fixture](examples/python-fixture).

**The config is executable policy.** A change can edit it to weaken its own checks. checkdocket reports that as a `policy.config-changed` warning, which does not change the verdict. To enforce the checks that existed before the change:

```bash
checkdocket verify --base origin/main --config-from base --execute
```

This pins the *config*, not the test files or scripts it calls; `tests.*` findings point at changes to those.

### Execution contract

With `--execute`, checkdocket spawns each check with `shell: false` and a literal argument array; metacharacters in arguments are never interpreted by a shell. Before spawning, the executable file is strictly validated: it must be a **valid ELF binary for this host** (magic, class, version, `e_type`, and `e_machine` matching the architecture) or a **shebang script with a non-empty interpreter**; anything else — including a file that merely carries the ELF magic but is truncated, corrupted, or built for another architecture — is `BLOCKED` (exit 4).

The check exists because glibc's `execvp` (which Node/libuv inherits) silently runs an `ENOEXEC`-rejected file's raw contents through `/bin/sh`; magic bytes alone do not establish validity (phase 3.4 review, R1-1). A *shebang* script is executed by the interpreter named in its shebang (commonly a shell) — that is explicit, intended behavior; what is refused is the implicit fallback for files with no recognized or invalid format. The same validation applies to the supervisor binary.

Under supervision the check is executed **without `execvp` at all**: the supervisor opens the file, checks the format through that same descriptor and `fexecve()`s it, so an `ENOEXEC` rejection is a hard error (exit 126, "found but not executable"; 127 means not found) and can never become a shell wrap. Pre-spawn validation is **not** atomic execution verification: in unsupervised fallback mode libuv still spawns by path, so a file replaced between validation and spawn could in principle hit the fallback — a documented residual race (R1-2, see [docs/trust-boundary.md](docs/trust-boundary.md)); the supervised path closes it by executing the validated descriptor.

Checks receive only `PATH`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TERM`, `CI`, `NO_COLOR` and what `passEnv` names. `HOME` and `TMPDIR` point to a fresh temporary directory (add `HOME` to `passEnv` if a toolchain needs yours), and `PYTHONPYCACHEPREFIX` points there too so stale bytecode is not reused.

## Verdicts and exit codes

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `PASS` | 0 | Every required check ran and passed, and no policy rule failed |
| `FAIL` | 1 | A required check failed or timed out, or a policy rule failed |
| (usage) | 2 | Bad arguments, config, base ref, or receipt; no verdict |
| `INCOMPLETE` | 3 | Required evidence is missing: not executed, skipped, could not start, no test ran, tree changed, no required check |
| `BLOCKED` | 4 | A safety boundary stopped a required check |
| `ERROR` | 5 | The verifier could not produce a trustworthy result |

Precedence is `ERROR` > `FAIL` > `BLOCKED` > `INCOMPLETE` > `PASS`. `status` exits with the code of the verdict while the receipt is fresh, 3 when it is stale or missing, and 5 when the file was altered. `report` exits 0 when it renders a receipt, whatever the verdict in it, so gate CI on `verify`.

## Receipts

Every run produces a JSON receipt (`.checkdocket/runs/<id>.json`) and a Markdown report (`.checkdocket/runs/<id>.md`). The receipt records:

- **Subject:** repository, base/head commits, merge base, diff SHA-256, changed files.
- **Policy:** config path, source (worktree or base), config SHA-256.
- **Runner:** OS, arch, Node version, `processCleanup` mode.
- **Checks:** id, status, executable, args, working directory, timing, exit code/signal, stdout/stderr excerpts (redacted), logs.
- **Findings:** rule-based observations (`policy.config-changed`, `run.interrupted`, `run.supervisor-killed`, `subject.changed-during-run`, …).
- **Limitations:** what the receipt does not cover.

Receipts are validated against [schemas/verification-receipt.v1.schema.json](schemas/verification-receipt.v1.schema.json) and checked for verdict consistency before being written. `report` re-validates any receipt it renders and rejects malformed or self-contradictory ones. Format: [docs/receipt-format.md](docs/receipt-format.md).

## Platform compatibility

| Platform | Status |
| --- | --- |
| Linux x86_64 / arm64 (glibc) | **Tested** — full suite, native supervisor, all CI |
| Linux musl | Not tested (design is arch/libc-agnostic by construction) |
| macOS | Untested (CLI should work; native supervisor untested) |
| Windows | Unsupported for the native supervisor; CLI untested |
| Node.js 22 / 24 / 26 | **Tested** (CI matrix) |
| npm 10 / 11 / 12 | **Tested** (packaging validation) |

## Security and limitations

- **No sandbox and no network isolation.** A check can read your files and the verifier's own environment (via `/proc` on Linux), and can tamper with receipts. Do not run untrusted code on a machine that holds secrets.
- **Receipts are unsigned.** `report` rejects malformed or self-contradictory receipts but cannot detect a consistent forgery.
- **Redaction is pattern-based** and can miss secrets.
- **Git-ignored files and submodule contents** are not hashed.
- **A file changed and then restored** during the run is not noticed.
- **Process cleanup:** on Linux, when a subreaper supervisor is available (built or compiled on demand, passes the runtime probe), each check runs under it: it sweeps orphaned descendants, handles SIGTERM/SIGINT/SIGHUP/SIGQUIT, and enforces a backstop timeout (exit 124) if the verifier dies. Elsewhere — non-Linux, no compiler, unusable/unsafe cache, `CHECKDOCKET_NO_SUPERVISOR=1`, failed validation, or failed probe — cleanup is process-group + `/proc` tracker only and detached descendants can survive. The receipt's `runner.processCleanup` and limitation line say which mode ran and why. If a check kills the supervisor mid-run, the receipt records a `run.supervisor-killed` finding (verdict never PASS). The runtime probe confirms *behavior*, not origin-trust. See [docs/trust-boundary.md](docs/trust-boundary.md).
- **Executable validation is not atomic with execution.** Under supervision the race is closed; in unsupervised fallback mode a file replaced in the validation-to-spawn window could in principle reach the `execvp` shell fallback (residual R1-2, documented).
- **Signals:** SIGINT/SIGTERM/SIGHUP/SIGQUIT are handled gracefully (receipt written, exit 3, the finding names the signal). SIGKILL is uncatchable: no receipt is written, and the supervisor backstop still terminates the check at its timeout. No guarantee is made for other signals.
- **Under supervision** a command that was signalled and one that voluntarily exited with 128+N share a single exit-code channel and decode identically (e.g. `exit 137` reads as SIGKILL); unsupervised mode distinguishes them. See [docs/receipt-format.md](docs/receipt-format.md).
- **Test counts and weakened-test findings are pattern matching.** Unknown runners are not judged, and a determined edit can avoid the patterns. See [what it cannot tell you](docs/real-world-problems.md#what-it-still-cannot-tell-you).
- **No security certification is claimed.** The project has had independent reviews (phases 3.3, 3.4, 3.6); findings and their remediation status are documented in [docs/security-findings.md](docs/security-findings.md) and the phase reports. Unresolved findings stay listed.

Details: [docs/threat-model.md](docs/threat-model.md) and [docs/trust-boundary.md](docs/trust-boundary.md).

## Troubleshooting

Common errors, what they mean, and how to fix them: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).

## Documentation map

| Document | Purpose |
| --- | --- |
| [README.md](README.md) | This file: overview, install, quick start, configuration, limitations |
| [AGENTS.md](AGENTS.md) | Guide for AI coding agents: commands, layout, invariants, gotchas |
| [docs/real-world-problems.md](docs/real-world-problems.md) | The reported problems behind each feature, with sources |
| [docs/agents.md](docs/agents.md) | Stop hook for Claude Code and Codex |
| [docs/github-action.md](docs/github-action.md) | Gating pull requests |
| [docs/architecture.md](docs/architecture.md) | Internal design, flow, decisions |
| [docs/trust-boundary.md](docs/trust-boundary.md) | What `--execute` means; what is and is not enforced |
| [docs/threat-model.md](docs/threat-model.md) | Threats, mitigations, residuals |
| [docs/receipt-format.md](docs/receipt-format.md) | Receipt fields, verdicts, exit codes, findings |
| [docs/security-findings.md](docs/security-findings.md) | Security register: findings, fixes, status |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Common errors and fixes |
| [docs/reviewer-handoff.md](docs/reviewer-handoff.md) | Entry point for independent reviewers |
| [docs/brand.md](docs/brand.md) | Visual identity specification |
| [ROADMAP.md](ROADMAP.md) | What is planned, what is not |
| [CHANGELOG.md](CHANGELOG.md) | Version history |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development setup, rules, release process |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting (owner steps included) |
| [SUPPORT.md](SUPPORT.md) | Where to get help |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Contributor Covenant 2.1 |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The short version: `npm run check` must pass (lint, typecheck, build, 170+ tests on Node 22/24/26); behavior changes need a failing test first; nothing may turn missing evidence into `PASS`; documentation must match the implementation; no shell execution, network calls, or telemetry.

## License

Apache-2.0. See [LICENSE](LICENSE).
