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

## Fits a phone screen

Terminals narrower than 74 columns get the stamp view (or use `--format mini`):

```
>checkdocket_
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃  ▲  I N C O M P L E T E  ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
██████░░░░░░ 1/2 checks
────────────────────────────────
✔ lint                      PASS
▲ test                  NO TESTS
```

An outdated `PASS` shows as `STALE`, and commits you have not pushed are flagged.

## Install on any computer

Needs Node.js 22+ and Git.

```bash
git clone https://github.com/0nNyx-code/checkdocket && cd checkdocket && npm ci && npm link
checkdocket init --agent claude   # hook + skill for Claude Code
checkdocket verify --execute
```

New dependencies are listed as `deps.added`, so invented package names get a human look. The agent skill is in [skills/checkdocket](skills/checkdocket/SKILL.md).

## Start in a minute

Needs **Node.js 22+** and **Git**; tested on **Linux** (see [platforms](docs/details.md#platform-compatibility)).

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
| Scripts | `verify --format json`, `status --format json`, [exit codes](docs/details.md#verdicts-and-exit-codes) |

<p align="center"><img src="assets/receipt-html.png" alt="The same receipt as a self-contained HTML page" width="620"></p>

The green picture is a fingerprint of the diff, drawn the way OpenSSH draws key fingerprints. Two receipts with the same picture describe the same change. It identifies; it does not sign.

> **Status:** early alpha. The npm package is not published; install from source as above. Video of 0.2.0, before the terminal card existed: [25.6 s launch film](https://github.com/0nNyx-code/checkdocket/releases/download/v0.2.0/checkdocket-launch.mp4), [GIF](assets/demo.gif).

## What it is not

- Not proof that a change is correct, secure, or safe to merge.
- Not a sandbox. With `--execute`, configured commands run with your permissions.
- Not a test runner, static analyser, coding agent, or hosted service.
- Not a novel idea: several tools do something similar. See [docs/competitive-landscape.md](docs/competitive-landscape.md).

## More

[How it works, verdicts, platforms and security](docs/details.md)
