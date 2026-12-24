# checkdocket

Turn a software change into a reviewable verification receipt.

> `checkdocket` is an **internal working name**. Nothing has been published or registered. Status: early alpha (0.2.0).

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

**Distribution: the tarball ships the compiled CLI; the native supervisor is built on the host.** `npm pack` (with lifecycle scripts, or after `npm run build`) produces a tarball containing the compiled `dist/` modules, the schemas and the docs — a consumer needs Node.js ≥22 and Git only, never TypeScript or `tsconfig.json`, to run `checkdocket`. The package is `private: true` and not published; the flow above (clone + `npm ci` + `npm run build`) remains the primary supported install. The native subreaper supervisor (`dist/supervisor/cd-supervisor`) is architecture- and libc-specific, so **no prebuilt binary ships**: on first run the CLI compiles one from the packaged `src/executor/supervisor.c` with `cc`/`gcc`/`clang` and caches it under `~/.cache/checkdocket/` (override with `CHECKDOCKET_CACHE_DIR`). This is a runtime build, not an npm lifecycle script, so it works on npm 10, 11 and 12 alike — including npm 11/12, which block dependency `prepare` scripts by default (`allowScripts`) and, on npm 12, refuse `git+…` dependency fetches (`EALLOWGIT`). Hosts without a C compiler degrade honestly to process-group-only cleanup (the receipt says why). The cache is permission-hardened (phase 3.6.1): directories checkdocket creates are `0700`, compiled supervisor binaries are explicitly `0755` regardless of umask, and cache locations or entries that are group/other-writable, foreign-owned, symlinked, or otherwise unsafe are refused (or safely rebuilt) — never silently accepted; an unusable cache degrades to an honest `process-group-only` fallback with a receipt instead of aborting the run. `CHECKDOCKET_CACHE_DIR` should be absolute and outside the repository being verified (a relative value resolves against the cwd; a cache write inside the repo trips `subject.changed-during-run`). These are POSIX checks against other local users and misconfiguration — not protection against a same-user attacker, and not an authenticity guarantee for the compiled binary (the behavior probe confirms it *works*, not where it came from). Verified end-to-end (phase 3.5, re-verified phase 3.6.1): pack → install the tarball into a fresh prefix on npm 10.9.11 / 11.21.3 / 12.2.2 → `checkdocket --version` → a real `verify --execute` run, with and without a compiler on `PATH`. `npm pack --dry-run` alone is not sufficient packaging evidence; the phase-3.4 review found the old source-only tarball unusable (R5-1).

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
      executable: npm         # a program; strictly validated ELF or shebang only (no implicit shell)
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

**Execution contract.** With `--execute`, checkdocket spawns each check with `shell: false` and a literal argument array; metacharacters in arguments are never interpreted by a shell. Before spawning, the executable file is strictly validated: it must be a **valid ELF binary for this host** (magic, class, version, `e_type`, and `e_machine` matching the architecture) or a **shebang script with a non-empty interpreter**; anything else — including a file that merely carries the ELF magic but is truncated, corrupted or built for another architecture — is `BLOCKED` (exit 4). The check exists because glibc's `execvp` (which Node/libuv inherits) silently runs an `ENOEXEC`-rejected file's raw contents through `/bin/sh`; magic bytes alone do not establish validity (phase 3.4 review, R1-1). Note precisely: a *shebang* script is executed by the interpreter named in its shebang (commonly a shell) — that is explicit, intended behavior; what is refused is the implicit fallback for files with no recognized or invalid format. The same validation applies to the supervisor binary. Under supervision the check is executed **without `execvp` at all**: the supervisor opens the file, checks the format through that same descriptor and `fexecve()`s it, so an `ENOEXEC` rejection is a hard error (exit 126, "found but not executable"; 127 means not found) and can never become a shell wrap. Pre-spawn validation is **not** atomic execution verification: in unsupervised fallback mode libuv still spawns by path, so a file replaced between validation and spawn could in principle hit the fallback — a documented residual race (R1-2, see [docs/trust-boundary.md](docs/trust-boundary.md)); the supervised path closes it by executing the validated descriptor.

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
- Process cleanup: on Linux, when a subreaper supervisor is available — the built `dist/supervisor/cd-supervisor`, or one compiled on demand from the packaged source (first use, cached; needs a C compiler) — and passes the runtime probe, each check runs under it: it sweeps orphaned descendants after the check exits, handles SIGTERM/SIGINT/SIGHUP/SIGQUIT, and enforces a backstop timeout (exit 124) if the verifier dies. Elsewhere — non-Linux, no compiler (on-demand build impossible), an unusable or unsafe supervisor cache location or entry (phase 3.6.1), `CHECKDOCKET_NO_SUPERVISOR=1`, a failed strict supervisor validation, or a failed runtime probe — cleanup is process-group + `/proc` tracker only and detached descendants can survive. The receipt's `runner.processCleanup` and limitation line say which mode ran and why. If a check kills the supervisor mid-run, the receipt records a `run.supervisor-killed` finding (verdict never PASS): a check can always defeat same-user cleanup by killing it — that is inside the no-sandbox boundary, not something the supervisor can defend against. The runtime probe confirms *behavior* (the command runs, its status propagates, orphan reparenting works); it is not a trust or authenticity check against a same-user attacker. See [docs/trust-boundary.md](docs/trust-boundary.md).
- Executable validation happens before the spawn and is not atomic with it. Under supervision the race is closed (the supervisor executes the very descriptor it validated); in unsupervised fallback mode a file replaced in the validation-to-spawn window could in principle reach the `execvp` shell fallback (residual R1-2, documented in [docs/trust-boundary.md](docs/trust-boundary.md)).
- The verifier handles SIGINT/SIGTERM/SIGHUP/SIGQUIT by stopping gracefully (receipt written, exit 3, the finding names the signal). SIGKILL is uncatchable: no receipt is written, and the supervisor backstop still terminates the check at its timeout. No guarantee is made for other signals.
- Under supervision a command that was signalled and one that voluntarily exited with 128+N share a single exit-code channel and decode identically (e.g. `exit 137` reads as SIGKILL); unsupervised mode distinguishes them. See [docs/receipt-format.md](docs/receipt-format.md).
- No GitHub Action or agent adapters yet: see [ROADMAP.md](ROADMAP.md).

Details: [docs/threat-model.md](docs/threat-model.md) and [docs/trust-boundary.md](docs/trust-boundary.md). Reviewers: start with [docs/reviewer-handoff.md](docs/reviewer-handoff.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
