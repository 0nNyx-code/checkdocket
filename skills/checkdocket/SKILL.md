---
name: checkdocket
description: Proves what was actually verified before work is called finished. Use this skill whenever you have edited code and are about to say done, fixed, working or "tests pass", when committing, pushing or opening a pull request, or when the user asks to verify, check or prove a change, even if they do not mention checkdocket.
compatibility: Node.js 22+, Git, and the checkdocket command
---

# checkdocket

Your summary is a claim. The receipt is the evidence.

## Steps

1. If `checkdocket --version` fails, ask the user before installing:
   `git clone https://github.com/0nNyx-code/checkdocket && cd checkdocket && npm ci && npm link`
2. No `.checkdocket.yml`? Run `checkdocket init`, then show the user the commands it found.
   `--execute` runs them with full user permissions, so get a yes first.
3. After the last edit run `checkdocket verify --execute --format plain`.
4. Right before reporting, run `checkdocket status --format plain`. `STALE` means verify again.

## Report

Give the verdict word, the checks that ran, every finding, and what was not checked.

| Result | Meaning | Do |
| --- | --- | --- |
| `PASS` | Configured checks passed on this code | Say which checks. Not proof of correctness |
| `FAIL` | A check failed | Fix the cause |
| `INCOMPLETE` | Something did not run or ran no tests | Do not say done |
| `deps.added` | New package name | Confirm it exists on the registry and is the intended one |
| `tests.*` | Tests deleted, skipped or weakened | Restore them, or tell the user why |

Never edit tests, `.checkdocket.yml` or the receipt just to get a `PASS`.
