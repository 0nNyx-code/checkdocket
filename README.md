<p align="center">
  <img src="assets/logo.jpg" alt="checkdocket — turn a software change into a reviewable verification receipt" width="780">
</p>

<h3 align="center">Turn a software change into a reviewable verification receipt.</h3>

<p align="center">
  Deterministic local checks, test-count evidence, diff integrity, and coding-agent hooks.<br>
  <strong>Zero AI calls · Zero network calls · Zero telemetry</strong>
</p>

<p align="center">
  <a href="https://github.com/0nNyx-code/checkdocket/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/0nNyx-code/checkdocket/ci.yml?branch=main&label=CI&style=flat-square" alt="CI status"></a>
  <a href="https://github.com/0nNyx-code/checkdocket/releases"><img src="https://img.shields.io/github/v/tag/0nNyx-code/checkdocket?sort=semver&filter=v*&label=release&style=flat-square" alt="Latest release"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/0nNyx-code/checkdocket"><img src="https://api.scorecard.dev/projects/github.com/0nNyx-code/checkdocket/badge" alt="OpenSSF Scorecard"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/0nNyx-code/checkdocket?style=flat-square" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-10b981?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22 or newer">
</p>

<p align="center">
  <a href="#why-checkdocket">Why checkdocket</a> ·
  <a href="#output-gallery">Output Gallery</a> ·
  <a href="#how-it-works">How It Works</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#ai-coding-agents--github-actions">Agents & CI</a> ·
  <a href="#cli-reference-verdicts--configuration">CLI & Config</a> ·
  <a href="#platform-support--security">Security</a> ·
  <a href="#documentation-hub">Docs</a>
</p>

<p align="center">
  <img src="assets/demo.gif" alt="checkdocket overview animation — diff inspection, policy checks, and verification receipts" width="720">
  <br>
  <sub>▶ <a href="https://github.com/0nNyx-code/checkdocket/releases/download/v0.2.0/checkdocket-launch.mp4">Watch the 25.6 s launch film (1080p MP4)</a> · Status: early alpha (0.2.x, install from source or release tarball)</sub>
</p>

---

## Why checkdocket?

> **"All tests pass"** is a claim. **A receipt** is evidence.

When a teammate or an AI coding agent finishes a change, you rarely know whether the checks ran **on the latest edit**, whether the test runner **actually executed any tests**, or whether a test was **skipped or weakened** to get a green exit code.

**checkdocket** runs your repository's own configured commands and writes a schema-validated JSON receipt plus human-readable views (terminal card, phone stamp, Markdown report, PR summary, and self-contained HTML):

- **Diff-bound subject** — records `base`, `mergeBase`, `head`, `diffSha256`, and all changed files (committed, staged, unstaged, and untracked). Edit one byte later and `checkdocket status` marks the receipt `STALE`.
- **Evidence beyond exit code 0** — parses real test counts from `node:test`, Jest, Vitest, Mocha, pytest, unittest, Go, and Cargo, and inspects diffs for weakened tests or newly added dependencies (`deps.added`).
- **Hardened local execution** — runs nothing without `--execute`; spawns checks with `shell: false`, an environment allowlist, time/output caps, strict ELF/shebang validation, and a Linux C subreaper supervisor (`fexecve`) to sweep orphaned descendants.
- **Offline & neutral** — works identically whether a human or an AI agent wrote the patch; invokes no LLM, makes no network requests, and collects no telemetry.

### Failure modes checkdocket catches

| What goes wrong in practice | What checkdocket reports |
| --- | --- |
| Tests passed, then another edit landed | `checkdocket status` reports **`STALE`** and names every changed file |
| Test command matched 0 files and exited `0` | **`NO TESTS`** (`check.no-tests-ran`) → verdict **`INCOMPLETE`** |
| A pipe (`cmd \| tail`) masked a failing exit code | **`DOUBTFUL`** (`check.hidden-failures`) → verdict **`INCOMPLETE`** |
| A test was deleted, skipped, focused, or lost assertions | **`tests.*`** finding pointing at the exact file |
| `\|\| true`, `--passWithNoTests`, or `continue-on-error` slipped in | **`tests.bypass-added`** finding |
| A new (possibly hallucinated) dependency was added | **`deps.added`** finding for human review |
| The change modified `.checkdocket.yml` itself | **`policy.config-changed`** warning (enforce old config with `--config-from base`) |

Every rule above comes from documented real-world incidents. Sources and reproductions: **[docs/real-world-problems.md](docs/real-world-problems.md)**.

> [!IMPORTANT]
> **What checkdocket is NOT**
> - **Not proof** that a change is correct, secure, or safe to merge — verdicts cover only the configured checks.
> - **Not a sandbox.** With `--execute`, configured commands run with your user permissions.
> - **Not** a test runner, static analyser, coding agent, or hosted SaaS.
> - **Not** a novel category — see **[docs/competitive-landscape.md](docs/competitive-landscape.md)** for an honest comparison with similar tools.

---

## Output Gallery

Every run saves `.checkdocket/runs/<id>.json` and `.checkdocket/runs/<id>.md`, and can be rendered into whichever surface fits your screen or workflow.

### Full Terminal Card (`verify` / `status` in a TTY, or `--format card`)

<p align="center">
  <img src="assets/terminal-card.png" alt="checkdocket terminal receipt card showing INCOMPLETE verdict despite exit 0" width="680">
  <br>
  <sub>Every command in this run exited <code>0</code> — yet the verdict is still <strong><code>INCOMPLETE</code></strong> because <code>node:test</code> ran 0 tests and the diff triggered <code>tests.skipped</code>, <code>tests.bypass-added</code>, and <code>policy.config-changed</code>.</sub>
</p>

<details>
<summary><strong>HTML Receipt Page</strong> — self-contained shareable report (<code>--format html</code>)</summary>
<br>

```bash
checkdocket report --format html > receipt.html
```

<p align="center">
  <img src="assets/receipt-html.png" alt="Self-contained HTML verification receipt with OpenSSH-style diff fingerprint" width="620">
</p>

The green randomart grid is a visual fingerprint of `diffSha256` (drawn the way OpenSSH renders key fingerprints). Two receipts with the same picture describe the exact same diff — it identifies the change; it does not cryptographically sign it. Output HTML escapes all untrusted text and ships a strict `default-src 'none'` CSP.

</details>

<details>
<summary><strong>Phone / Narrow Terminal Stamp</strong> — automatic under 74 columns (or <code>--format mini</code>)</summary>
<br>

```text
>checkdocket_
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃  ▲  I N C O M P L E T E  ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
██████░░░░░░ 1/2 checks
────────────────────────────────
✔ lint                      PASS
▲ test                  NO TESTS
```

When an earlier `PASS` becomes outdated, the stamp switches to `S T A L E` (never showing a stale `PASS`) and flags local commits that have not been pushed yet.

</details>

<details>
<summary><strong>Pull Request Summary</strong> — paste into PRs or GitHub Step Summaries (<code>--format pr</code>)</summary>
<br>

```bash
checkdocket report --format pr
```

```markdown
### checkdocket: PASS

1 of 1 required checks passed.

| Check | Status | Result | Time |
| --- | --- | --- | --- |
| `unit-tests` | PASS | `41 tests, 1 skipped` | 1.2 s |

<details><summary>What was checked</summary>

- 1 changed files since `origin/main` (merge base `aaaaaaaaaaaa`)
- Head `bbbbbbbbbbbb`
- Diff SHA-256 `0123456789abcdef...`
- Config `.checkdocket.yml`, as it was before this change
- Reproduce with `checkdocket verify --base origin/main --config-from base --execute`

</details>
```

</details>

<details>
<summary><strong>Scripts & CI Pipelines</strong> — pipe-safe plain lines and strict JSON (<code>--format plain</code> / <code>--format json</code>)</summary>
<br>

Piped output automatically switches to stable plain lines (no ANSI colour codes, honours `NO_COLOR` and `FORCE_COLOR`):

```text
$ checkdocket verify --execute --format plain
FAIL     unit-tests - exit code 1
Verdict: FAIL
Receipt: .checkdocket/runs/20261224T092607479Z-a4efedfa.json

$ checkdocket status --format json
{
  "state": "STALE",
  "verdict": "PASS",
  "runId": "20261226T062430714Z-79d4b1cf",
  "detail": "1 file changed since the checks ran.",
  "changedSince": ["src/cart.js"],
  "headMoved": false
}
```

</details>

---

## How It Works

```mermaid
flowchart TD
    subgraph S1["1. Inspect & Policy"]
        direction LR
        A["git/inspect<br/>base · mergeBase · head<br/>diffSha256 · changed files"] --> B["config/load<br/>.checkdocket.yml<br/>JSON Schema + path checks"]
        B --> C["policy & diff scan<br/>sensitive paths · tests.*<br/>deps.added · config-changed"]
    end

    subgraph S2["2. Hardened Execution (--execute)"]
        direction LR
        D["checks/schedule → executor<br/>shell:false · env allowlist<br/>Linux subreaper fexecve / pgroup"] --> E["evidence & drift check<br/>testCounts parser<br/>did tree change mid-run?"]
    end

    subgraph S3["3. Verified Receipt & Surfaces"]
        direction LR
        F["receipts/verdict + validate<br/>pure verdict function<br/>schema + consistency check"] --> G["reporters<br/>.json · .md · card<br/>mini · pr · html"]
    end

    S1 --> S2 --> S3
```

The core verification engine (`verify()` in `src/core/verify.ts`) has no dependency on the CLI, so custom tooling or CI runners can call it directly. Full internal flow and design decisions: **[docs/architecture.md](docs/architecture.md)** and **[docs/receipt-format.md](docs/receipt-format.md)**.

---

## Quick Start

Requires **Node.js 22+** and **Git**.

### 1. Install

```bash
git clone https://github.com/0nNyx-code/checkdocket.git
cd checkdocket
npm ci && npm run build && npm link
```

<details>
<summary>Alternative install options (without <code>npm link</code>, or from a release tarball)</summary>
<br>

- **Run directly without `npm link`:**
  ```bash
  node /path/to/checkdocket/dist/src/cli/main.js --version
  ```
- **Install from the latest GitHub Release tarball (no TypeScript needed at runtime):**
  ```bash
  npm install -g https://github.com/0nNyx-code/checkdocket/releases/download/v0.2.0/checkdocket-0.2.0.tgz
  ```
  On Linux hosts with `cc`/`gcc`/`clang`, the native subreaper supervisor compiles on first run into `~/.cache/checkdocket/` (`CHECKDOCKET_CACHE_DIR` to override). Hosts without a C compiler degrade honestly to process-group cleanup and record why in the receipt.

</details>

### 2. Verify any Git repository

```bash
checkdocket init                # detects your test/lint/typecheck commands → .checkdocket.yml
checkdocket verify --execute    # runs the configured checks and writes the receipt
checkdocket status              # later: FRESH, STALE, NONE, or ALTERED?
```

`checkdocket init` never executes project code — it inspects your repository root and writes `.checkdocket.yml` for you to review first.

| Ecosystem | Auto-detected by `checkdocket init` |
| --- | --- |
| **JavaScript / TypeScript** | `npm`, `pnpm`, `yarn`, `bun` (`test`, `test:unit`, `typecheck`, `lint`) |
| **Python** | `pytest` and `unittest` via `uv`, `poetry`, `.venv`/`venv`, or `python3` |
| **Go** | `go test ./...` and `go vet ./...` (`go.mod`) |
| **Rust** | `cargo test` (`Cargo.toml`) |
| **Make** | `make test` (`Makefile` with a `test:` target) |

### 3. Pick what fits your workflow

| Goal | Command / Integration | Guide |
| --- | --- | --- |
| **Keep Claude Code or Codex honest** | `checkdocket init --agent claude` (or `codex`) | [docs/agents.md](docs/agents.md) |
| **Gate GitHub Pull Requests** | `uses: 0nNyx-code/checkdocket@main` | [docs/github-action.md](docs/github-action.md) |
| **Paste a compact PR summary** | `checkdocket report --format pr` | [src/reporters/pr.ts](src/reporters/pr.ts) |
| **Share or archive an HTML receipt** | `checkdocket report --format html > receipt.html` | [docs/receipt-format.md](docs/receipt-format.md) |
| **Enforce base-branch policy** | `checkdocket verify --config-from base --execute` | [docs/details.md](docs/details.md#configuration) |
| **Drive scripts or custom CI** | `verify --format json`, `status --format json`, exit codes `0–5` | [Exit codes](#verdicts-and-exit-codes) |

---

## AI Coding Agents & GitHub Actions

<details>
<summary><strong>Claude Code & OpenAI Codex</strong> — Stop hook + built-in Agent Skill</summary>
<br>

```bash
checkdocket init --agent claude   # installs Stop hook in .claude/settings.json + skill
checkdocket init --agent codex    # installs Stop hook in .codex/hooks.json
```

When an agent is about to finish its turn and claims work is done, fixed, or passing (English and Indonesian phrases supported; `--always` checks every turn), `checkdocket hook stop` verifies whether a `FRESH PASS` receipt exists for the exact code on disk. If not, it sends the agent back once naming the exact gap — and never traps a session on error.

- Full hook protocol & manual agent prompt: **[docs/agents.md](docs/agents.md)**
- Reusable agent skill definition: **[skills/checkdocket/SKILL.md](skills/checkdocket/SKILL.md)**

</details>

<details>
<summary><strong>GitHub Action</strong> — gate pull requests with job summaries and uploaded receipts</summary>
<br>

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
      - run: npm ci                   # install what your own checks need
      - uses: 0nNyx-code/checkdocket@main   # pin a commit SHA for production use
```

By default the action runs with `config-from: base` so a PR cannot silently weaken its own checks, posts the receipt to `$GITHUB_STEP_SUMMARY`, uploads `latest.json` + `latest.html` as an artifact, and exposes `outputs.verdict`.

> [!WARNING]
> Always use `pull_request` with `permissions: contents: read` — **never** `pull_request_target`, because configured checks execute code from the PR without a sandbox. Full inputs & options: **[docs/github-action.md](docs/github-action.md)**.

</details>

---

## CLI Reference, Verdicts & Configuration

### Commands

| Command | Key Flags | Purpose |
| --- | --- | --- |
| `checkdocket init` | `[--force] [--agent claude\|codex]` | Detect project commands, write `.checkdocket.yml`, optionally install agent hook/skill |
| `checkdocket verify` | `[--execute] [--base <ref>] [--skip <id>]... [--config <file>] [--config-from worktree\|base] [--format card\|mini\|plain\|json]` | Inspect diff, evaluate policies, optionally execute checks, write validated receipt |
| `checkdocket status` | `[--format card\|mini\|plain\|json]` | Check if the latest receipt is still **`FRESH`**, **`STALE`**, **`NONE`**, or **`ALTERED`** |
| `checkdocket report` | `[--input <receipt.json>] [--format markdown\|json\|card\|mini\|pr\|html]` | Re-validate and render any receipt (always exits `0` on valid receipt; gate CI on `verify`) |
| `checkdocket config validate` | `[--config <file>]` | Validate `.checkdocket.yml` against JSON Schema without running checks |
| `checkdocket hook stop` | `[--execute] [--always]` | Coding-agent Stop hook entrypoint (reads JSON on stdin, prints `{}` or block decision) |

Common flags on all commands: `--cwd <dir>`, `--help`, `--version`.

### Verdicts and Exit Codes

| Verdict | Exit | Meaning |
| --- | :---: | --- |
| **`PASS`** | `0` | Every required check ran and passed, and no policy rule failed |
| **`FAIL`** | `1` | A required check failed or timed out, or a policy rule failed |
| *(usage)* | `2` | Invalid arguments, config, base ref, or receipt (no verdict produced) |
| **`INCOMPLETE`** | `3` | Missing required evidence: no `--execute`, skipped, 0 tests ran, hidden pipe failure, tree changed mid-run, or interrupted |
| **`BLOCKED`** | `4` | A safety boundary refused a required check (e.g. invalid binary format or path escape) |
| **`ERROR`** | `5` | The verifier could not produce a trustworthy result (or `status` detected an `ALTERED` receipt) |

Precedence is strictly **`ERROR` > `FAIL` > `BLOCKED` > `INCOMPLETE` > `PASS`**. `status` returns the receipt's verdict exit code when `FRESH`, `3` when `STALE` or `NONE`, and `5` when `ALTERED`.

<details>
<summary><strong>Configuration Reference</strong> (<code>.checkdocket.yml</code> — strict JSON Schema, unknown fields rejected)</summary>
<br>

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
      executable: npm         # strictly validated ELF binary or shebang script (shell: false)
      args: ["test"]
      workingDirectory: "."
      required: true
      timeoutSeconds: 300     # max 3600
      passEnv: []             # extra env vars to forward (values are redacted in receipts)
      allowNoTests: false     # true: allow 0 executed tests for this check
changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail           # fail | warn
  onTestWeakening: warn       # warn | fail | off
```

- JSON Schema: **[schemas/config.v1.schema.json](schemas/config.v1.schema.json)** · **[schemas/verification-receipt.v1.schema.json](schemas/verification-receipt.v1.schema.json)**
- Working examples: **[examples/node-fixture](examples/node-fixture)** · **[examples/python-fixture](examples/python-fixture)**
- Pin policy to the target branch so a PR cannot edit away its own checks:
  ```bash
  checkdocket verify --base origin/main --config-from base --execute
  ```

</details>

---

## Platform Support & Security

### Platform & Runtime Matrix

| Platform / Runtime | Status | Notes |
| --- | --- | --- |
| **Linux x86_64 / arm64 (glibc)** | **Full CI** | Full unit + integration + adversarial suites, native C subreaper supervisor, packaging CI |
| **macOS** | **CI Smoke** | Verified in CI (`macos-latest`); process-group cleanup fallback (no Linux subreaper) |
| **Windows** | **CI Smoke** | Verified in CI (`windows-latest`); Node shim for `npm`/`npx`, process-group fallback, native supervisor unsupported |
| **Linux musl** | Untested | Architecture/libc-agnostic C source by design |
| **Node.js 22 / 24 / 26** | **Full CI Matrix** | Tested on every push and pull request |
| **npm 10 / 11 / 12** | **Packaging CI** | Real `npm pack` → fresh-prefix install → `verify --execute` |

### Trust Boundary & Security Highlights

- **No sandbox & no network isolation.** Do not run `--execute` on untrusted repositories on a machine holding secrets.
- **No implicit shell execution.** Checks run with `shell: false` and literal `args`. Executables are strictly validated (host-matching ELF header or non-empty shebang). Under the Linux subreaper supervisor, the validated file descriptor is executed directly via `fexecve()` — eliminating glibc's `execvp` → `/bin/sh` fallback.
- **Hardened supervisor cache.** Directories are `0700`, compiled binaries are `0755`, and unsafe/foreign-owned/symlinked cache entries degrade honestly to `process-group-only` cleanup with a receipt note rather than aborting or trusting untrusted files.
- **Receipts are consistent, not signed.** `report` validates schema + verdict derivation, and `status` checks content hashes, but receipts are unsigned — re-run `verify` when trust matters.
- **Independent reviews.** Undergone three independent security reviews (phases 3.3, 3.4, 3.6); all findings and open residuals remain transparently tracked in **[docs/security-findings.md](docs/security-findings.md)**.

---

## Documentation Hub

<table>
  <tr>
    <td valign="top" width="50%">
      <strong>Guides & Workflows</strong>
      <ul>
        <li><a href="docs/details.md"><strong>docs/details.md</strong></a> — Deep dive: install, commands, config, execution contract</li>
        <li><a href="docs/real-world-problems.md"><strong>docs/real-world-problems.md</strong></a> — Evidence & sources behind every rule</li>
        <li><a href="docs/agents.md"><strong>docs/agents.md</strong></a> — Stop hooks for Claude Code & OpenAI Codex</li>
        <li><a href="docs/github-action.md"><strong>docs/github-action.md</strong></a> — Gating pull requests in GitHub Actions</li>
        <li><a href="docs/TROUBLESHOOTING.md"><strong>docs/TROUBLESHOOTING.md</strong></a> — Common errors and fixes</li>
        <li><a href="AGENTS.md"><strong>AGENTS.md</strong></a> — Repo commands, layout & invariants for AI agents</li>
      </ul>
    </td>
    <td valign="top" width="50%">
      <strong>Architecture, Security & Project</strong>
      <ul>
        <li><a href="docs/architecture.md"><strong>docs/architecture.md</strong></a> — Internal design, module boundaries, decisions</li>
        <li><a href="docs/receipt-format.md"><strong>docs/receipt-format.md</strong></a> — Receipt v1 schema, findings & exit semantics</li>
        <li><a href="docs/trust-boundary.md"><strong>docs/trust-boundary.md</strong></a> — What <code>--execute</code> enforces and what it does not</li>
        <li><a href="docs/threat-model.md"><strong>docs/threat-model.md</strong></a> — Threats, mitigations & residual risks</li>
        <li><a href="docs/security-findings.md"><strong>docs/security-findings.md</strong></a> — Independent review register & status</li>
        <li><a href="docs/competitive-landscape.md"><strong>docs/competitive-landscape.md</strong></a> — Honest comparison with similar tools</li>
      </ul>
    </td>
  </tr>
</table>

Additional project files:
[CHANGELOG.md](CHANGELOG.md) ·
[ROADMAP.md](ROADMAP.md) ·
[CONTRIBUTING.md](CONTRIBUTING.md) ·
[SECURITY.md](SECURITY.md) ·
[SUPPORT.md](SUPPORT.md) ·
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) ·
[docs/reviewer-handoff.md](docs/reviewer-handoff.md) ·
[docs/brand.md](docs/brand.md) ·
[CITATION.cff](CITATION.cff)

---

## Contributing & License

Contributions are welcome — read **[CONTRIBUTING.md](CONTRIBUTING.md)** before opening a pull request. The short version:

- `npm run check` must pass (Biome lint, TypeScript typecheck, build, and full test suite across Node 22/24/26).
- Behavior changes require a failing test first; nothing may turn missing evidence into `PASS`.
- Documentation must match the implementation; no implicit shell execution, network calls, or telemetry.

Licensed under the **[Apache-2.0 License](LICENSE)**.
