# Security policy

checkdocket runs repository-configured commands, so security reports matter.

The project is not yet published and has **no private reporting channel**. Before it is published, the maintainer must enable one (for example GitHub private vulnerability reporting) and name it here. Until then, send reports directly to whoever gave you this code, and do not put exploit details in public places.

Please include the version, what you did, what happened, and what you expected.

In scope: a `PASS` without the evidence for it, commands running without `--execute`, shell injection, writes outside the repository caused by the tool itself, secrets in receipts that redaction should have caught.

Out of scope: a configured command doing harmful things under `--execute`. That is documented: there is no sandbox. See [docs/threat-model.md](docs/threat-model.md).

Only the latest version receives fixes.
