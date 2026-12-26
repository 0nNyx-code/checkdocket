# Security policy

checkdocket runs repository-configured commands, so security reports matter.

## Reporting a vulnerability

Report security vulnerabilities privately via GitHub's **Security** tab → **Report a vulnerability**:

- https://github.com/0nNyx-code/checkdocket/security/advisories/new

Please do **not** open public issues for security vulnerabilities or post exploit details in public places.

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

## Repository security configuration

Repository-level security controls status:

- [x] **Private vulnerability reporting**: enabled (*Security* tab → *Report a vulnerability*).
- [ ] **Secret scanning** + **push protection**: verify in *Settings* → *Code security and analysis*.
      CI already runs a pinned, checksum-verified gitleaks scan on every push/PR
      (`.github/workflows/ci.yml`, `secret-scan` job) as a repository-controlled complement.
- [x] **Dependabot configuration**: `.github/dependabot.yml` is committed and active.
- [x] **OpenSSF Scorecard**: workflow committed and publishing results
      (`.github/workflows/scorecard.yml`).
- [x] **Branch protection** on `main`: requires CI checks (`check`, `packaging`,
      `secret-scan`, `audit`), conversation resolution, and blocks force pushes.
