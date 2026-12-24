# Threat model

The assets are the user's machine and secrets, and the honesty of the verdict. This document lists what is mitigated and what is not; it does not make the tool "secure".

| Threat | Mitigation | What remains |
| --- | --- | --- |
| Malicious repository config | Nothing runs without `--execute`; commands are listed first; strict schema; no implicit shell (executables strictly validated — ELF class/version/`e_type`/`e_machine` vs. host, or a shebang with a non-empty interpreter — and the supervisor executes via `fexecve` on the validated descriptor, with no `execvp`/`/bin/sh` fallback); `--config-from base` | With `--execute` the config can run anything as you, including `bash -c`. It can request secrets with `passEnv`. |
| Config weakened by the change under test | `policy.config-changed` warning; `--config-from base` | The warning does not change the verdict. Tests and scripts themselves can be weakened and are not detected. |
| Malicious test or build scripts | Filtered environment, temporary `HOME`, time limits, process-tree cleanup | No sandbox. Scripts can read and write your files, use the network, read `/proc/<pid>/environ` of the verifier, and rewrite receipts. A SIGKILLed verifier leaves children to their own limits. |
| Untrusted pull requests | No CI integration shipped yet | Running this on untrusted code needs a disposable machine with no secrets. Never use `pull_request_target` or a persistent self-hosted runner for it. |
| Secrets in environment or logs | Environment allowlist; `passEnv` values of 6+ characters and known token shapes redacted before writing; `.env` is never loaded | Unknown formats, encoded or split secrets get through. `passEnv` values shorter than 6 characters are not redacted (they would match ordinary output). Stream hashes are of unredacted output. |
| Path traversal, symlink escapes | Working directories and relative executables resolved and confined; config must be in the repo; runs directory checked; `latest.*` replaced, not followed | Absolute executables are allowed by design. Checks can create links while running. A `--config` symlink can point outside the repo. |
| Repository shadowing a command | Relative `PATH` entries and `PATH` entries resolving inside the repository are skipped | A repository that the user has placed on their `PATH` outside of the run can still shadow a name. |
| Stale build artefacts giving a false `PASS` | Fresh Python bytecode cache per run | Other caches (ignored build output, test caches, `node_modules`) are used as found. |
| Git configuration that executes programs | `fsmonitor`, external diff and textconv off; `GIT_*` variables dropped | Clean filters and other settings in an existing `.git/config` still apply. Do not verify an untrusted *directory*; clone it yourself. |
| Changes hidden from Git | assume-unchanged / skip-worktree give `INCOMPLETE`; an active `.git/info/exclude` gives a `subject.local-exclude` warning | `.gitignore`d files are invisible; the exclude warning does not change the verdict. |
| Output flooding, hung processes | Bounded buffers, per-check and global time limits, process-group kill, Linux subreaper supervisor (sweeps reparented descendants by pid), supervisor backstop timeout if the verifier dies, `/proc` tracker fallback | Fallback mode (non-Linux / no compiler) still samples every 100 ms; no memory, CPU or disk limits. |
| Malformed YAML/JSON, huge diffs | Size limits, alias limit, schema validation, 10,000 changed-file limit | Hashing very large files is slow and is not covered by the time limit. |
| False confidence from incomplete checks | Explicit statuses; missing required evidence is never `PASS`; limitations in every receipt | A `PASS` is only as good as the configured checks. |
| Compromised dependencies | Two runtime dependencies, exact versions, lockfile | No provenance verification or automated audit beyond `npm audit` by hand. |
| Forged receipts | Schema and consistency checks | Receipts are unsigned. |
