<p align="center">
  <img src="assets/logo.jpg" alt="checkdocket — turn a software change into a reviewable verification receipt" width="760">
</p>

<p align="center">
  <strong>Turn a software change into a reviewable verification receipt.</strong><br>
  <sub>Deterministic local checks · test-count evidence · diff integrity · coding-agent hooks<br>
  Zero AI calls · zero network calls · zero telemetry</sub>
</p>

<p align="center">
  <a href="https://github.com/0nNyx-code/checkdocket/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/0nNyx-code/checkdocket/ci.yml?branch=main&label=CI&style=flat-square" alt="CI status"></a>
  <a href="https://github.com/0nNyx-code/checkdocket/releases"><img src="https://img.shields.io/github/v/tag/0nNyx-code/checkdocket?sort=semver&filter=v*&label=release&style=flat-square" alt="Latest release"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/0nNyx-code/checkdocket"><img src="https://api.scorecard.dev/projects/github.com/0nNyx-code/checkdocket/badge" alt="OpenSSF Scorecard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/0nNyx-code/checkdocket?style=flat-square" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-10b981?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22 or newer">
</p>

<p align="center">
  <sub><a href="#three-steps">Three steps</a> · <a href="#what-it-catches">What it catches</a> · <a href="#how-it-works">How it works</a> · <a href="#receipts">Receipts</a> · <a href="#pick-your-workflow">Workflows</a> · <a href="#cli--verdicts">CLI</a> · <a href="#platform--security">Security</a> · <a href="#documentation">Docs</a></sub>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="Terminal demo: checkdocket init, verify --execute writes a PASS receipt, then editing one file turns status to STALE" width="680">
  <br>
  <sub>▶ <a href="https://github.com/0nNyx-code/checkdocket/releases/download/v0.2.0/checkdocket-launch.mp4">25.6 s launch film</a> · early alpha 0.3.x · npm package not published yet</sub>
</p>

---

## Three steps

<p align="center">
  <img src="assets/howto-workflow.png" alt="Three-step checkdocket workflow: init detects checks, verify --execute runs them and writes a PASS receipt, editing one file turns status to STALE." width="880">
</p>

```bash
git clone https://github.com/0nNyx-code/checkdocket.git && cd checkdocket
npm ci && npm run build && npm link      # needs Node.js 22+ and Git

cd your-repo
checkdocket init                         # detects test / lint / typecheck commands → .checkdocket.yml
checkdocket verify --execute             # runs them and writes the receipt
checkdocket status                       # later: does that receipt still match the code?
```

`init` only writes `.checkdocket.yml` — review it before `--execute`.

<details>
<summary><b>Other install options</b> — no <code>npm link</code>, or from the release tarball</summary>

```bash
node /path/to/checkdocket/dist/src/cli/main.js --version
npm install -g https://github.com/0nNyx-code/checkdocket/releases/download/v0.3.0/checkdocket-0.3.0.tgz
```

On Linux hosts with `cc`/`gcc`/`clang`, the native subreaper supervisor compiles on first run into `~/.cache/checkdocket/` (`CHECKDOCKET_CACHE_DIR` overrides). Hosts without a C compiler degrade honestly to process-group cleanup and say so in the receipt.

</details>

---

## What it catches

> **"All tests pass"** is a claim. **A receipt** is evidence.

| What goes wrong | What checkdocket shows |
| --- | --- |
| Tests passed, then the code was edited | `STALE` + the changed files |
| The test command matched 0 tests and exited `0` | `NO TESTS` → verdict `INCOMPLETE` |
| A pipe hid the failing exit code | `DOUBTFUL` → verdict `INCOMPLETE` |
| A test was deleted, skipped, focused, or lost assertions | `tests.*` finding with the exact file |
| `\|\| true` or `--passWithNoTests` slipped in | `tests.bypass-added` |
| A new (possibly invented) dependency was added | `deps.added` |
| The change edited `.checkdocket.yml` itself | `policy.config-changed` |

Each rule comes from documented real-world incidents — sources and reproductions: **[docs/real-world-problems.md](docs/real-world-problems.md)**.

> [!IMPORTANT]
> **What it is not:** proof that a change is correct or safe to merge, a sandbox, a test runner, a static analyser, or a hosted service. With `--execute`, your configured commands run with your permissions. Comparison with similar tools: **[docs/competitive-landscape.md](docs/competitive-landscape.md)**.

---

## How it works

```mermaid
flowchart LR
    subgraph S1["1 · inspect the change"]
        A["git diff<br/>base · merge base · head · diffSha256"] --> B["policy scan<br/>tests.* · deps.added · sensitive paths"]
    end
    subgraph S2["2 · run your checks"]
        C["configured commands<br/>shell:false · env allowlist · subreaper"] --> D["evidence<br/>exit status · test counts · tree drift"]
    end
    subgraph S3["3 · receipt"]
        E["schema + pure verdict<br/>PASS · FAIL · BLOCKED · INCOMPLETE · ERROR"] --> F["surfaces<br/>card · mini · pr · html · json"]
    end
    S1 --> S2 --> S3
```

Nothing runs without `--execute`; the core never touches the network or an AI model, and the verdict is a pure function of check statuses plus findings. Internals: **[docs/architecture.md](docs/architecture.md)**.

---

## Receipts

<table>
<tr>
<td width="46%" valign="top">
  <img src="assets/terminal-card.png" alt="Desktop terminal receipt card: INCOMPLETE verdict, progress bar, checks, findings and diff fingerprint" width="100%">
  <sub><b>Terminal card</b> — <code>verify</code> / <code>status</code> in a TTY, or <code>--format card</code></sub>
</td>
<td width="54%" valign="top">
  <img src="assets/receipt-html.png" alt="Self-contained HTML verification receipt with summary, progress bar, checks, findings and diff fingerprint" width="100%">
  <sub><b>HTML receipt</b> — <code>checkdocket report --format html</code></sub>
</td>
</tr>
</table>

Every command in the terminal shot exited `0` — the verdict is still `INCOMPLETE` because `node:test` ran 0 tests. The green grid is a fingerprint of `diffSha256` (drawn like OpenSSH randomart): same picture, same change. It identifies the diff; it does not sign it. The HTML page is one self-contained file with a strict `default-src 'none'` CSP and escapes all untrusted text.

<details>
<summary><b>More formats</b> — phone stamp, PR summary, plain lines, JSON</summary>

**Phone / narrow terminal (under 74 columns, or `--format mini`).** A stale `PASS` always becomes `STALE`; unpushed commits are flagged:

```text
>checkdocket_
┏━━━━━━━━━━━━━━━━┓
┃  ✖  S T A L E  ┃
┗━━━━━━━━━━━━━━━━┛
████████████ 2/2 checks
────────────────────────────────────────────────
✔ unit-tests                                PASS
✔ lint                                      PASS
────────────────────────────────────────────────
next: checkdocket verify --execute
```

**Pull request summary (`--format pr`)** — paste into PRs or GitHub Step Summaries:

```markdown
### checkdocket: PASS

1 of 1 required checks passed.

| Check | Status | Result | Time |
| --- | --- | --- | --- |
| `unit-tests` | PASS | `41 tests, 1 skipped` | 1.2 s |
```

**Scripts & pipelines (`--format plain` / `--format json`)** — piped output switches to stable plain lines automatically:

```text
$ checkdocket verify --execute --format plain
FAIL     unit-tests - exit code 1
Verdict: FAIL
Receipt: .checkdocket/runs/20261224T092607479Z-a4efedfa.json

$ checkdocket status --format json
{ "state": "STALE", "verdict": "PASS", "changedSince": ["src/cart.js"], "headMoved": false }
```

</details>

---

## Pick your workflow

| You want | Use | Guide |
| --- | --- | --- |
| Keep Claude Code or Codex honest | `checkdocket init --agent claude` (or `codex`) | [docs/agents.md](docs/agents.md) |
| Gate pull requests | `uses: 0nNyx-code/checkdocket@main` | [docs/github-action.md](docs/github-action.md) |
| A summary to paste into a PR | `checkdocket report --format pr` | [src/reporters/pr.ts](src/reporters/pr.ts) |
| A page to share or archive | `checkdocket report --format html > receipt.html` | [docs/receipt-format.md](docs/receipt-format.md) |
| Enforce the base branch's policy | `checkdocket verify --config-from base --execute` | [docs/details.md](docs/details.md#configuration) |
| Scripts or custom CI | `--format json`, exit codes `0–5` | [Verdicts](#verdicts--exit-codes) |

<details>
<summary><b>Agent Stop hook &amp; GitHub Action</b> — setup snippets</summary>

```bash
checkdocket init --agent claude   # Stop hook in .claude/settings.json + agent skill
checkdocket init --agent codex    # Stop hook in .codex/hooks.json
```

When an agent claims work is done, fixed, or passing, `checkdocket hook stop` checks for a `FRESH PASS` receipt for the current code, sends the agent back once with the exact gap, and never traps a session on error. Protocol: **[docs/agents.md](docs/agents.md)** · skill: **[skills/checkdocket/SKILL.md](skills/checkdocket/SKILL.md)**.

```yaml
# .github/workflows/checkdocket.yml
name: checkdocket
on: pull_request
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0              # required to compute merge base
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - uses: 0nNyx-code/checkdocket@main   # pin a commit SHA for production use
```

The action runs with `config-from: base`, writes the receipt to `$GITHUB_STEP_SUMMARY`, uploads `latest.json` + `latest.html`, and exposes `outputs.verdict`. Always use `pull_request` with `permissions: contents: read` — never `pull_request_target`. Inputs: **[docs/github-action.md](docs/github-action.md)**.

</details>

---

## CLI & verdicts

| Command | Purpose |
| --- | --- |
| `checkdocket init [--force] [--agent claude\|codex]` | Detect project commands, write `.checkdocket.yml` |
| `checkdocket verify [--execute] [--base <ref>] [--skip <id>]... [--config-from worktree\|base] [--format card\|mini\|plain\|json]` | Inspect diff, evaluate policies, run checks, write receipt |
| `checkdocket status [--format card\|mini\|plain\|json]` | Is the latest receipt `FRESH`, `STALE`, `NONE`, or `ALTERED`? |
| `checkdocket report [--format markdown\|json\|card\|mini\|pr\|html]` | Re-validate and render any receipt |
| `checkdocket config validate [--config <file>]` | Validate `.checkdocket.yml` without running checks |
| `checkdocket hook stop [--execute] [--always]` | Coding-agent Stop hook entrypoint |

### Verdicts & exit codes

| Verdict | Exit | Meaning |
| --- | :---: | --- |
| **`PASS`** | `0` | Required checks ran and passed, no policy rule failed |
| **`FAIL`** | `1` | A required check failed/timed out, or a policy rule failed |
| *(usage)* | `2` | Invalid arguments, config, base ref, or receipt |
| **`INCOMPLETE`** | `3` | Missing evidence: no `--execute`, skipped, 0 tests, hidden pipe failure, tree changed mid-run |
| **`BLOCKED`** | `4` | A safety boundary refused a required check |
| **`ERROR`** | `5` | No trustworthy result (or `status` found an `ALTERED` receipt) |

Precedence: **`ERROR` > `FAIL` > `BLOCKED` > `INCOMPLETE` > `PASS`**. `status` returns the receipt's verdict exit code when `FRESH`, `3` when `STALE` or `NONE`, `5` when `ALTERED`.

<details>
<summary><b>Configuration reference</b> (<code>.checkdocket.yml</code> — strict JSON Schema, unknown fields rejected)</summary>

```yaml
schemaVersion: 1
project:
  name: example-project
verification:
  defaultBase: origin/main
  maxRunSeconds: 900          # whole run cap (max 7200)
  maxOutputBytes: 200000      # excerpt per stream (max 1048576)
  retainFullLogs: false       # true: save redacted full logs (10 MiB cap/stream)
  checks:
    - id: unit-tests
      name: Unit tests
      executable: npm         # validated ELF binary or shebang script (shell: false)
      args: ["test"]
      workingDirectory: "."
      required: true
      timeoutSeconds: 300     # max 3600
      passEnv: []             # extra env vars to forward (values redacted)
      allowNoTests: false     # true: allow 0 executed tests for this check
changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail           # fail | warn
  onTestWeakening: warn       # warn | fail | off
```

Schemas: [config.v1](schemas/config.v1.schema.json) · [receipt.v1](schemas/verification-receipt.v1.schema.json) · Examples: [node-fixture](examples/node-fixture) · [python-fixture](examples/python-fixture) · `init` recognises npm/pnpm/yarn/bun, pytest/unittest (uv, Poetry, venv), Go, Cargo and `make test`.

</details>

---

## Platform & security

- **Linux x86_64 / arm64** — full CI, native C subreaper supervisor. **macOS / Windows** — CI smoke, process-group cleanup fallback. **Node 22 / 24 / 26**, npm 10 / 11 / 12 — tested.
- **No implicit shell.** Checks run with `shell: false`, literal args, an env allowlist, and time/output caps. Executables must be a host-matching ELF header or a non-empty shebang.
- **No network, no AI, no telemetry.** The core never calls out; verdicts are a pure function of check statuses and findings.
- **Unsigned receipts.** `report` validates schema + verdict derivation and `status` checks content hashes, but receipts are not signed — re-run `verify` when trust matters. Independent reviews and open residuals: **[docs/security-findings.md](docs/security-findings.md)**.

Full matrix and boundaries: **[docs/details.md](docs/details.md)** · **[docs/trust-boundary.md](docs/trust-boundary.md)** · **[docs/threat-model.md](docs/threat-model.md)**.

---

## Documentation

| Start here | Go deeper |
| --- | --- |
| [docs/details.md](docs/details.md) — install, commands, config, platform notes | [docs/architecture.md](docs/architecture.md) — internal design & module boundaries |
| [docs/real-world-problems.md](docs/real-world-problems.md) — evidence behind every rule | [docs/receipt-format.md](docs/receipt-format.md) — receipt schema & findings |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — error messages and fixes | [docs/security-findings.md](docs/security-findings.md) — review register & status |
| [AGENTS.md](AGENTS.md) — repo commands & invariants for coding agents | [docs/competitive-landscape.md](docs/competitive-landscape.md) — honest comparison |

Also: [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [SUPPORT.md](SUPPORT.md) · [CITATION.cff](CITATION.cff) · [docs/brand.md](docs/brand.md)

---

## Contributing & license

Run `npm run check` (Biome lint, typecheck, build, tests) before a PR. Behaviour changes need a failing test first; nothing may turn missing evidence into `PASS`. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** first.

Licensed under the **[Apache-2.0 License](LICENSE)**.
