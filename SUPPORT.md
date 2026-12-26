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

- **Bugs and feature requests:** open an issue in the
  [GitHub issue tracker](https://github.com/0nNyx-code/checkdocket/issues) using
  the matching template.
- **Security problems:** must **NOT** go into public issues. Report privately
  via [SECURITY.md](SECURITY.md) (*Security* tab → *Report a vulnerability*).

## What kind of help is on offer

- Usage questions, configuration help, interpreting a receipt or verdict.
- Bug reports with a minimal reproduction using the bug-report issue template.
- Feature requests — note that the project deliberately keeps runtime
  dependencies minimal and refuses shell execution, network calls, and
  telemetry; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Not supported

- Running untrusted repositories on machines with secrets (the tool has no
  sandbox; this is documented, not a defect).
- The native C subreaper supervisor on Windows or macOS (both platforms are
  smoke-tested in CI using process-group cleanup fallback; Linux is the primary
  full-suite target).
- Backports to older versions.
