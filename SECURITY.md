# Security policy

checkdocket runs repository-configured commands, so security reports matter.

## Reporting a vulnerability

The project is not yet published and has **no private reporting channel**. Before it is
published, the maintainer must enable one and name it here. Until then, send reports directly to
whoever gave you this code, and do not put exploit details in public places.

**Owner: the exact manual steps to enable a channel (do this before accepting outside
contributions):**

1. **GitHub private vulnerability reporting** — on the public repository: *Settings* → *Code
   security and analysis* → enable **Private vulnerability reporting**. After that, replace the
   paragraph above with: "Report privately via the repository's *Security* tab → *Report a
   vulnerability*."
2. Alternatively or additionally, a dedicated contact address (e.g. a `security@` alias). Never
   invent one until it exists; a placeholder that bounces is worse than none.
3. Update this file and `docs/reviewer-handoff.md` in the same change.

Please include: the version (`checkdocket --version`), what you did, what happened, and what you
expected. A minimal reproduction repository is ideal.

## What is in scope

- A `PASS` without the evidence for it.
- Commands running without `--execute`.
- Shell injection: metacharacters in configured arguments being interpreted.
- Writes outside the repository caused by the tool itself.
- Secrets appearing in receipts that redaction should have caught.
- Supervisor/cache problems that cause *unsound cleanup claims* (e.g. a receipt claiming
  `subreaper-supervisor` while descendants survived).

## What is out of scope

- A configured command doing harmful things under `--execute`. That is documented behavior: there
  is no sandbox. See [docs/threat-model.md](docs/threat-model.md) and
  [docs/trust-boundary.md](docs/trust-boundary.md). Reports of this kind will be answered with the
  relevant documentation, not a fix.
- Findings that require an attacker who already has unrestricted access as the same user (that is
  the documented no-sandbox boundary). The cache permission checks (phase 3.6.1) defend against
  *other* local users and misconfiguration; they are not authenticity guarantees.
- Unresolved findings that are already honestly documented (e.g. the unsupervised
  validation-to-execution residual race R1-2). Improving them is roadmap work, not a vulnerability.

## Process

- Only the latest version receives fixes.
- Target: acknowledgment within 7 days while the project is small; no guarantee during the
  unpublished/early-alpha phase.
- Fixed vulnerabilities get a CHANGELOG entry and, where the receipt format or trust-boundary
  documentation described the old behavior, a documentation update in the same release.

## Repository security configuration (owner checklist)

These are GitHub account/repository settings that cannot be enabled from files in this repository.
They are **not currently enabled** unless the owner says otherwise; the workflows and docs below
are prepared for them:

- [ ] **Private vulnerability reporting** (steps above).
- [ ] **Secret scanning** + **push protection**: *Settings* → *Code security and analysis* →
      enable both. CI already runs a pinned, checksum-verified gitleaks scan on every push/PR
      (`.github/workflows/ci.yml`, `secret-scan` job) as a repository-controlled complement.
- [ ] **Dependabot alerts + security updates**: `.github/dependabot.yml` is committed; GitHub
      activates it automatically for public repos — verify it appears under *Security* →
      *Dependabot* after publication.
- [ ] **OpenSSF Scorecard**: the workflow is committed
      (`.github/workflows/scorecard.yml`); publishing results to the Security tab and the badge
      requires the repository to be public. See the workflow header.
- [ ] **Branch protection** on the default branch: require the CI checks (`check`, `packaging`,
      `secret-scan`, `audit`), require branches to be up to date before merge, disallow force
      pushes. The owner steps are spelled out in `docs/OPEN_SOURCE_READINESS_REPORT.md`.
