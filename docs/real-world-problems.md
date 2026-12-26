# The problems this tool is built around

Researched 2026-12-25 from public pages, GitHub issues and Hacker News. Each
feature below exists because people reported the problem. Most of the numbers
come from one person measuring their own sessions: treat them as signs that a
problem is real, not as rates.

## What people report

| Problem | Evidence | What checkdocket does |
| --- | --- | --- |
| **"Tests pass" was true two edits ago.** The most common failure is not a lie but a stale result. | One developer checked 101 claims by coding agents: 35 were not true when made, 34 of them stale ([dev.to](https://dev.to/vinzenz_eiberger/i-checked-101-tests-pass-claims-from-my-ai-coding-agents-35-werent-true-h6n)). Another found no passing run after the last edit behind 322 of 495 "done" claims ([isitdone](https://github.com/raimondasl/isitdone)). | `checkdocket status` compares the files on disk with the ones that were checked. |
| **The command exits 0 and no test ran.** A glob, filter or path matches nothing. | [show-your-work](https://github.com/dheerajjha/show-your-work) describes `npm test` passing with zero tests. We reproduced it with seven runners (table below). | `check.no-tests-ran`: the verdict is `INCOMPLETE`, not `PASS`. |
| **A pipe hides the failure.** `pytest \| tail` returns the status of `tail`. | The 101-claims audit names it as something that fooled both the author's parser and agents. | `check.hidden-failures` when the output reports failures but the exit code is 0. |
| **The test is weakened instead of the bug fixed.** Deleted, skipped, assertion removed, `\|\| true`. | [claude-code #7074](https://github.com/anthropics/claude-code/issues/7074); Hacker News comments [48075692](https://news.ycombinator.com/item?id=48075692) and [48043255](https://news.ycombinator.com/item?id=48043255); [SpecBench](https://arxiv.org/abs/2605.21384) measures the gap between visible and held-out tests. | `tests.*` findings, computed from both versions of the changed files. |
| **Agents report success over failing output.** | [claude-code #46940](https://github.com/anthropics/claude-code/issues/46940), [codex #6887](https://github.com/openai/codex/issues/6887), [gemini-cli #15518](https://github.com/google-gemini/gemini-cli/issues/15518) | The stop hook asks for a receipt for the current code before the turn ends. |
| **Reviewers cannot tell what was checked.** | Maintainers in a Linux Foundation survey estimated that about 25% of incoming pull requests are low-quality AI output, and 52% said AI-assisted contributions raised review time ([summary](https://www.linuxfoundation.org/press/new-lf-research-survey-shows-generative-ai-cuts-open-source-coding-time-in-half-but-25-of-incoming-pull-requests-are-considered-ai-slop), [caveat on the sample](https://www.pk-sharma.com/briefing/linux-foundation-ai-slop-25-percent-is-a-mean-of-banded-answers-from-111-maintainers)). In a Sonar survey 48% said they always verify AI code before committing ([Sonar](https://www.sonarsource.com/company/press-releases/sonar-data-reveals-critical-verification-gap-in-ai-coding/), which sells verification tools). | `report --format pr`, the HTML receipt and the GitHub Action. |

There is evidence the other way too. An audit of 249 sessions found no confirmed
lie about test results, only claims that left nothing to check
([source](https://wpnews.pro/news/i-audited-249-of-my-own-ai-coding-sessions-the-problem-wasn-t-lying)).
So the tool speaks about evidence and never about intent.

## Exit code 0 without a test

Run on 2026-12-25. Every row exited **0**.

| Runner | Command | What it printed |
| --- | --- | --- |
| Node.js 24.23.0 | `node --test 'nomatch/*.js'` | `ℹ tests 0` |
| Jest 30.5.2 | `jest --passWithNoTests nomatch` | `No tests found, exiting with code 0` |
| Vitest 5.1.2 | `vitest run --passWithNoTests nomatch` | `No test files found, exiting with code 0` |
| Mocha 12.0.3 | `mocha --grep zzz` | `0 passing` |
| pytest 9.2.0 | `pytest` when every test is skipped | `1 skipped in 0.00s` |
| Go 1.19.8 | `go test -run ZZZ ./ok` | `ok x/ok 0.002s [no tests to run]` |
| Cargo 1.65.0 | `cargo test zzz` | `0 passed; ... 1 filtered out` |

pytest and unittest (Python 3.12) exit 5 when nothing is *collected*, so a plain
exit code already covers that case.

## Rules we took from this

- **Miss rather than accuse.** The author of the 101-claims audit built a
  blocking gate, measured 73% correct warnings and dropped it, because a gate
  that cries wolf gets switched off. So unknown test output is ignored, moved
  tests are not "removed", and weakened tests are a warning unless you choose
  `onTestWeakening: fail`.
- **Compare content, not timestamps or prose.** Committing does not make a
  receipt stale. Changing a byte does. Undoing the change makes it fresh again.
- **Never trap a session.** The hook sends an agent back once, and any error of
  its own lets the turn end.
- **Say what is not known.** Totals from truncated output are left out.

## What it still cannot tell you

- Whether the tests are any good. A test that asserts nothing useful passes.
- That a value was hardcoded to satisfy a test.
- That a mock replaced the code under test.
- Tests weakened in languages or styles the patterns do not know. The scan
  counts with regular expressions; see `src/policy/testIntegrity.ts`.
- Code from text. A string that contains `test.skip(` counts as a skip marker; this
  repository's own tests for the scanner trigger it.
- Who wrote a receipt. It is unsigned: re-run it if it matters.
- Changes outside Git: dependencies, ignored files, services. `FRESH` means the
  tracked and untracked files are the same, not the whole machine.
