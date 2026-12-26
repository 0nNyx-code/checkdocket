# Troubleshooting

Common errors, what they mean, and what to do. Error strings are quoted from
the actual implementation; if you see something not listed here, check
[docs/trust-boundary.md](trust-boundary.md) first — many "bugs" are
documented behavior.

## Setup and installation

### `ERR_MODULE_NOT_FOUND` when running the CLI

You are running from a source checkout without building, or from a broken
install. Run `npm run build` (or reinstall from the tarball — see the README's
distribution section). The published tarball ships the compiled `dist/`; a
source tree needs one build.

### `checkdocket: command not found` after `npm link`

Your npm global bin directory is not on `PATH` (`npm bin -g` shows it). Or run
the CLI directly: `node /path/to/checkdocket/dist/src/cli/main.js`.

### Tests fail: "no C compiler" / supervisor tests skipped

The supervisor-related tests need `cc`, `gcc`, or `clang`. Install one (e.g.
`apt install build-essential`). Without a compiler the suite skips the
supervisor tests and validates the fallback path instead — that is honest
degradation, not a failure.

## Configuration and usage

### `Config file not found: …/.checkdocket.yml (run "checkdocket init")`

You ran `verify` in a repository without a config. Run `checkdocket init`,
edit it, then `checkdocket config validate`.

### `The config file must be inside the repository.`

`--config` pointed outside the repo. Configs must live inside the verified
repository (path-traversal rule).

### Verdict `INCOMPLETE` right after `verify` (no `--execute`)

Expected: without `--execute` no checks run, so required evidence is missing.
Add `--execute` to actually run the configured commands.

### `check.no-tests-ran`: `INCOMPLETE` although the command exited 0

The test runner reported that it executed nothing. Usual causes: a glob or path
that matches no file, a leftover filter (`-k`, `-run`, `--grep`), or every test
skipped. If zero tests is right for that check, set `allowNoTests: true`.

### `check.hidden-failures`

The output reports failed tests but the exit code was 0. Look for a pipe
(`pytest | tail`), `|| true` or a wrapper script that drops the status.

### `status` says `STALE` after I only built the project

A build wrote files Git does not ignore. Add them to `.gitignore`.

### `tests.*` warns about a refactoring

The scan counts tests, skips and assertions over the whole change. If fewer is
right, nothing needs doing: it is a warning. `onTestWeakening: off` disables it.

### Python tools are not found although my virtualenv is active

Directories inside the repository are skipped on `PATH`. `checkdocket init`
writes a check that calls `.venv/bin/python` explicitly; run it with the
virtualenv in place, or add that check by hand.

### `subject.changed-during-run` finding / `INCOMPLETE` after `--execute`

The repository changed while checks were running (a check wrote files, or you
edited concurrently). The result cannot describe the recorded diff. Commit or
gitignore generated files, then re-run. A common cause: pointing
`CHECKDOCKET_CACHE_DIR` inside the verified repository (the supervisor cache
write counts as a change). Keep the cache outside the repo.

### `Bad base ref` / `BASE_REF` errors

`verify` compares against the merge base of `origin/main` by default. Set
`verification.defaultBase` in the config, or pass `--base <ref>`. In a fresh
repo without `origin/main`, create the ref (`git update-ref
refs/remotes/origin/main HEAD`) or point `--base` at an existing ref.

### Exit code 2 with a config error

Run `checkdocket config validate` — it prints the schema violation. Unknown
fields are errors by design (strict schema).

## Execution and safety boundaries

### Check `BLOCKED` with "relative executable resolves outside the repository"

The executable (or a symlink it follows) resolves outside the repo. Working
directories and relative executables are confined to the repository by design.
Use a program from `PATH` (absolute, outside-repo binaries are fine as
`executable` names resolved through the filtered `PATH`), or move the script
inside the repo.

### Check `BLOCKED` with strict-validation reasons (ELF class/version/`e_type`/`e_machine`)

The executable is not a valid ELF binary for this host or a shebang script
with a non-empty interpreter. Truncated, corrupted, or wrong-architecture
files are blocked before spawn (phase 3.4 R1-1 — they would otherwise hit
glibc's `execvp` ENOEXEC `/bin/sh` fallback). Rebuild for the host arch, or
fix the shebang.

### Supervisor exit 126 / 127

Under supervision the check executable is `fexecve`d, never shell-wrapped:
126 = found but not executable (format refused, EACCES, kernel rejection),
127 = not found. The receipt's check reason carries the errno.

## Native supervisor and cache

### Receipt says `process-group-only` — why?

The limitation line names the reason. Common ones:

| Reason | Fix |
| --- | --- |
| `non-Linux platform` | None — the subreaper supervisor is Linux-only by design; fallback cleanup applies elsewhere. |
| `CHECKDOCKET_NO_SUPERVISOR=1` | Unset the variable. |
| `no usable C compiler (tried cc, gcc, clang)` | Install a compiler. |
| `the C compiler failed to build the supervisor` | Check `cc --version`; the source is `src/executor/supervisor.c` — report build errors as a bug with the compiler output. |
| `supervisor cache directory is unsafe (mode …)` | The cache root is group/other-writable or foreign-owned: `chmod 700` it (or `chown` to you), or set `CHECKDOCKET_CACHE_DIR` to a safe private directory. checkdocket never silently chmods an operator-owned directory. |
| `supervisor cache directory unusable: EACCES …` | The cache location is not writable/creatable: fix permissions or choose another `CHECKDOCKET_CACHE_DIR` (absolute, outside the repo, owned by you). |
| `supervisor cache entry path is a non-empty directory` | Something (or someone) put a directory where the binary goes. checkdocket refuses to recursively delete it: remove it (`rmdir` after emptying) or point `CHECKDOCKET_CACHE_DIR` elsewhere. |
| `runtime subreaper probe failed: …` | The compiled supervisor did not behave like a subreaper on this host (prctl blocked, binary replaced, or a fake). The receipt is honest about the degraded mode. If a real compiler produced it, report with `uname -a` and the probe details. |

The probe confirms *behavior*, not binary authenticity: it establishes that
subreaper reparenting works on this host for this binary. It is not a trust
check against a same-user attacker (see [trust-boundary.md](trust-boundary.md)).

### `Internal error` with exit 5

The verifier could not produce a trustworthy result. Since phase 3.6.1, cache
filesystem failures degrade to `process-group-only` with a receipt instead of
this — an exit-5 `Internal error` now means something genuinely unexpected.
Capture the stderr and report it (redacting private paths).

### Zombie/orphan processes after runs

Under supervision, the supervisor sweeps reparented descendants by parent pid
and reaps them; the verifier's `/proc` tracker is the fallback (100 ms
sampling — a descendant forked between samples in fallback mode can survive).
A `SIGKILL`ed verifier leaves its children to their own limits (documented).
If you see persistent orphans from a *supervised* run, that is a bug — report
with the receipt (`runner.processCleanup` should say `subreaper-supervisor`).

## Signals

- `SIGINT`/`SIGTERM`/`SIGHUP`/`SIGQUIT`: the run stops gracefully, a receipt
  is written (the `run.interrupted` finding names the signal), exit 3.
- `SIGKILL`: uncatchable — no receipt is written; the supervisor backstop
  (check timeout + 2 s, exit 124) still terminates the check and sweeps.
- Other signals: no guarantee is made.

## Receipts and reporting

### `report` says "Receipt is inconsistent"

The receipt's verdict contradicts its evidence (e.g. verdict `PASS` with a
failed required check), or it fails schema validation. This is the
forgery/self-contradiction guard. Regenerate with `verify`.

### A receipt claims `PASS` but a check looks wrong

Check `required`: optional checks that fail do not change the verdict. Check
`findings` and `limitations` — the receipt lists what it does not cover. A
verdict is about the configured checks only; it is not a claim that the change
is correct or secure.

### Secrets in output

Redaction is pattern-based (assignment-shaped `KEY=*** values ≥ 6 chars,
token-ish shapes) and applied to excerpts and logs. It can miss novel secret
formats. `passEnv` values are redacted at any length when printed bare. If
you find a leak, treat it as a security issue (see
[SECURITY.md](../SECURITY.md)).

## Platform notes

- **macOS/Windows**: the CLI is expected to work (Node.js), but the native
  supervisor is Linux-only and the suite is not run there. Expect
  `process-group-only` cleanup.
- **noexec `/tmp`**: the runtime probe passes its marker script as an argument
  to `sh` (never executed from disk), so a `noexec` tmp does not break the
  probe. The cache lives under `~/.cache` (or your `CHECKDOCKET_CACHE_DIR`),
  not `/tmp`.
- **Containers without `PR_SET_CHILD_SUBREAPER`**: the supervisor warns and
  degrades; the probe then fails and the receipt says `process-group-only`.

## Getting help

See [SUPPORT.md](../SUPPORT.md). Include: `checkdocket --version`, OS, Node
version, the command you ran, the receipt (`.checkdocket/runs/latest.json`,
redacted), and the Markdown report.
