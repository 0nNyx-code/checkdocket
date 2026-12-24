# Support

checkdocket is early-alpha software (0.2.x) and is not published to any package
registry yet. Support is best-effort from the maintainers; there is no paid
support channel and no response-time guarantee.

## Before asking

1. **Reproduce with the smallest case.** A minimal Git repository, the
   `.checkdocket.yml` you used, and the exact command you ran.
2. **Read the docs that match your problem:**
   - [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — common errors and what they mean.
   - [docs/trust-boundary.md](docs/trust-boundary.md) — what the tool does and does not
     promise (most "is this a bug?" questions land here: there is no sandbox).
   - [docs/receipt-format.md](docs/receipt-format.md) — receipt fields, verdicts, exit codes.
   - [README.md](README.md) — installation, quick start, configuration.
3. **Check the version.** Only the latest version receives fixes. Run
   `checkdocket --version` and include it in your report.

## Where to ask

- The repository is not public yet, so there is no public issue tracker or
  discussion board to point at. Until it is published, send questions and
  problems directly to whoever gave you this code.
- Security problems must NOT go into public issues. See [SECURITY.md](SECURITY.md).

## What kind of help is on offer

- Usage questions, configuration help, interpreting a receipt or verdict.
- Bug reports with a reproduction (see the bug-report issue template once the
  tracker is public; until then, the same structure by direct message).
- Feature requests — note that the project deliberately keeps runtime
  dependencies minimal and refuses shell execution, network calls, and
  telemetry; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Not supported

- Running untrusted repositories on machines with secrets (the tool has no
  sandbox; this is documented, not a defect).
- Windows (unsupported) and macOS (untested) as first-class targets.
- Backports to older versions.
