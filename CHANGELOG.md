# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-27

### Added

- `checkdocket status`: tells whether the latest receipt still describes the
  code on disk (`FRESH`, `STALE`, `NONE`, `ALTERED`) and names the files that
  changed. Content is compared, so committing a verified change keeps it fresh.
- Test evidence: summaries of node:test, Jest, Vitest, Mocha, pytest, unittest,
  Go and Cargo are read into an optional `tests` field per check.
- `tests.*` findings for deleted, skipped, focused or removed tests, removed
  assertions and constructs that hide failures. Policy: `onTestWeakening`.
- `checkdocket hook stop` and `init --agent claude|codex`: ask a coding agent
  for a receipt of the current code before it ends its turn.
- GitHub Action (`action.yml`).
- A receipt card in the terminal, `report --format card|pr|html`, and
  `--format card|plain|json` for `verify` and `status`. Piped output of `verify`
  is unchanged.

### Changed

- **A required check that exits 0 but ran no tests, or whose output reports
  failures, now makes the verdict `INCOMPLETE` instead of `PASS`.** Set
  `allowNoTests: true` on a check where zero tests is fine.
- Redesigned the desktop terminal receipt card (bold verdict stamp, progress
  bar, aligned checks, one-line findings, side-by-side diff fingerprint and
  metadata) and the self-contained HTML receipt (summary header, progress bar,
  finding cards). Wide terminals now also surface unpushed commits.
- `init` prints the created config path relative to the repository.
- README rewritten for a shorter, visual desktop read with new screenshots:
  `assets/howto-workflow.png` (three-step workflow), refreshed
  `assets/terminal-card.png` and `assets/receipt-html.png`; adds a compact
  "How it works" flow, and points the optional release-tarball install at
  v0.3.0.
- Release workflow gates `npm publish` on the `NPM_PUBLISH` repository
  variable (default off) instead of the removed `private` flag, so tagged
  releases stay green until npm Trusted Publishing is configured.
- Fixed the social preview asset (the tagline wraps on two lines instead of
  clipping at the 1280 px edge); filled in CITATION authors/version/date and
  corrected stale documentation references.
- Replaced the README hero GIF (formerly a 4.7 MB motion graphic) with an
  11 s recording of the real terminal flow — `init` → `verify --execute` PASS
  → edit → `status` STALE — 700×610, 168 KB.
- `init` detects the project's commands and base branch instead of writing a
  fixed npm example.
- The Markdown report has a "Tests" column.
- Receipts with a `tests` field are rejected by checkdocket 0.2.0, whose schema
  allows no unknown fields. This version still reads 0.2.0 receipts.

## [0.2.0] - 2026-12-25

### Added

- Open-source repository infrastructure: `SUPPORT.md`, `CHANGELOG.md`,
  `CITATION.cff`, pull-request template, bug-report and feature-request issue
  templates, Dependabot configuration, OpenSSF Scorecard workflow, and a
  release workflow (build → checksums → GitHub release → npm Trusted
  Publishing with provenance; publishing remains disabled until the owner
  enables it).
- CI: packaging job (npm pack → fresh-prefix consumer install → real
  `verify --execute` on Node 22/24/26, i.e. npm 10/11/12), native-supervisor
  sanity step, gitleaks secret-scan job (pinned binary + checksum), and an
  `npm audit` job. All jobs use `permissions: contents: read` and the
  `pull_request` event (no secrets exposed to untrusted PR code).
- `docs/TROUBLESHOOTING.md`, brand assets (`assets/`) and `docs/brand.md`
  design specification, and `docs/OPEN_SOURCE_READINESS_REPORT.md`.

### Changed

- Cache security remediation after the independent Phase 3.6 review
  (F-36-01, F-36-02, F-36-03 — see `docs/phase-3.6.1-remediation-report.md`):
  - an unusable or unsafe supervisor cache location/entry now degrades to an
    honest `process-group-only` fallback with a receipt instead of aborting
    the run without one;
  - cache entries are type-inspected before any removal: empty directories
    are safely rebuilt, non-empty directories are refused and left untouched
    (the cache tier performs no recursive deletion), symlinks are treated as
    redirected caches and replaced;
  - directories checkdocket creates are `0700`, compiled supervisor binaries
    are explicitly `0755` regardless of umask; group/other-writable,
    foreign-owned, or non-owner-executable cache entries are rejected and
    rebuilt, never silently accepted;
  - stale compile temporaries are swept; `format_ok()` preserves the kernel
    errno on read failure.
- README restructured (architecture diagram, real CLI examples, platform
  matrix, contribution and troubleshooting pointers); documentation counts
  and claims reconciled with the implementation (119 tests).

## [0.2.0] - 2026-12-24

Distribution and execution hardening after the independent Phase 3.4 review
(`docs/phase-3.5-remediation-report.md`, findings R5-1/R1-1/R4-1/R1-2/R2-1/
R3-1/D1), and the Phase 3.1–3.3 work that preceded it.

### Added

- npm distribution repair (R5-1): the tarball ships the compiled `dist/`
  modules (minus tests and the host-specific supervisor), the schemas, and
  the sources needed for the on-demand build; consumers need Node.js ≥22 and
  Git only — never TypeScript. The native subreaper supervisor is compiled on
  the consumer host on first use from the packaged `src/executor/supervisor.c`
  and cached under `~/.cache/checkdocket/` (`CHECKDOCKET_CACHE_DIR`
  override); verified end-to-end on npm 10, 11 and 12, with and without a
  compiler, and with `--ignore-scripts`.
- Fallback-free supervised execution (R1-1): the supervisor resolves,
  format-checks, and `fexecve()`s the same file descriptor — `execvp` and its
  ENOEXEC `/bin/sh` fallback are not used on the supervised path at all. New
  supervisor exit contract: 126 found-but-not-executable, 127 not found.
- Strict executable validation (`validateExecutable`): ELF class/version/
  `e_type`/`e_machine`-vs-host plus minimum header size; shebang must carry a
  non-empty interpreter. ELF-magic-only fakes (truncated, corrupted,
  wrong-architecture, payload) are `BLOCKED` before spawn.
- Hardened runtime subreaper probe (R4-1): the probe command must orphan a
  uniquely-named marker, leave a filesystem side effect, and propagate the
  distinctive status 42; do-nothing, status-only, pass-through, and prctl-less
  fakes fail. The probe establishes behavior, not origin-trust.
- Signal coverage (R3-1): the CLI handles SIGINT/SIGTERM/SIGHUP/SIGQUIT
  gracefully (receipt written, exit 3, the `run.interrupted` finding names the
  initiating signal); the supervisor handles the same four signals, escalates
  to SIGKILL after 0.8 s, sweeps, and enforces a backstop timeout (exit 124)
  if the verifier dies.
- `run.supervisor-killed` finding (F-02, phase 3.3): if a check kills the
  supervisor mid-run, the receipt records it and the verdict is never PASS.
- 15-scenario adversarial probe suite (`tests/adversarial/probe.py`) and the
  security-findings register (`docs/security-findings.md`).

### Changed

- Process-tree cleanup strengthened (CD-REV-001, phase 3.1): subreaper
  supervisor with parent-pid-only attribution; `/proc`-based verifier-side
  tracker as fallback.
- Receipt path redaction (CD-REV-002, phase 3.1) and `passEnv` assignment
  redaction at any length (phase 2).
- PATH entries that are relative or resolve inside the repository are skipped
  (cc618f5); local `info/exclude` silence is surfaced as a warning.
- Test suite grew from 52 (0.1.0) to 105 tests; all verdict, exit-code, and
  receipt-schema changes are test-pinned.

## [0.1.0] - 2026-12-22

### Added

- Initial release: `checkdocket init` / `config validate` / `verify` /
  `report`; versioned YAML configuration with JSON Schema validation;
  verification receipts (JSON + Markdown) validated against
  `schemas/verification-receipt.v1.schema.json`; verdict precedence
  `ERROR > FAIL > BLOCKED > INCOMPLETE > PASS` with exit codes 0–5; Git change
  manifest with SHA-256 diff hashing; per-check time limits, output caps,
  environment allowlist, temporary `HOME`/`TMPDIR`; pattern-based redaction;
  node-fixture and python-fixture examples; 52 tests; Apache-2.0 license;
  contributor documentation and CI workflow.

[Unreleased]: https://github.com/0nNyx-code/checkdocket/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/0nNyx-code/checkdocket/releases/tag/v0.3.0
[0.2.0]: https://github.com/0nNyx-code/checkdocket/releases/tag/v0.2.0
[0.1.0]: https://github.com/0nNyx-code/checkdocket/commit/ac47cfde38e1420dbffb8bf7cd6f5f41ed12aafa
