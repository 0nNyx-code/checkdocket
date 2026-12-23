# Trust boundary of `--execute`

## What `--execute` means, exactly

`checkdocket verify --execute` runs the commands listed in the configuration file as the same user,
on the same machine, with the same permissions as the person who typed the command. **This is not a
sandbox.** The words "verified", "receipt" and "PASS" never imply isolation.

## Inside the boundary (enforced by the tool)

- Nothing runs unless `--execute` is given. Without it, every check is `SKIPPED` and the verdict is
  `INCOMPLETE`.
- Only the configured `executable` + `args` run. No shell is involved; metacharacters in arguments
  are literal.
- Working directories and relative executables are resolved and confined to the repository;
  symlinks that escape are `BLOCKED`.
- `PATH` entries that are relative or resolve inside the repository are skipped, so repository
  files cannot shadow a bare command name.
- The child environment is an allowlist (`PATH`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TERM`, `CI`,
  `NO_COLOR`) plus whatever the check declares in `passEnv`. `HOME` and `TMPDIR` point to a fresh
  temporary directory, removed after the run.
- Per-check and whole-run time limits; output is buffered with hard caps.
- On timeout or signal, the process group is killed, and on Linux a `/proc`-based tracker kills
  recorded descendants, including ones that created their own session.
- `.env` files are never loaded. Pattern-based redaction is applied to all captured output before
  it is written.

## Outside the boundary (not enforced; do not pretend otherwise)

- **Filesystem:** a check can read and write everything the user can, including this tool's own
  receipts and the verifier's files.
- **Network:** unrestricted.
- **The verifier's environment:** on Linux a check can read `/proc/<verifier-pid>/environ` if the
  verifier's environment holds secrets the allowlist would have hidden. The allowlist protects
  against casual inheritance, not against a hostile process.
- **Receipt integrity:** receipts are written by the same user and can be rewritten by it. They are
  not signed and not authenticated (see docs/receipt-format.md).
- **Detached descendants (mitigated on Linux, with residuals):** when the subreaper supervisor is
  available (Linux + C compiler at build time), each check runs under `cd-supervisor`, which marks
  itself `PR_SET_CHILD_SUBREAPER`. Orphaned descendants of the check (setsid sessions, double-fork
  daemons) are reparented to the supervisor instead of init; when the check exits, the supervisor
  SIGKILLs and reaps exactly those reparented processes — attribution is by parent pid alone, never
  by name — then exits. A supervisor-side backstop timeout (check timeout + 2 s) also enforces the
  limit if the verifier itself dies. Residuals: the verifier-side `/proc` tracker still samples every
  100 ms and can miss a descendant forked between samples in fallback mode; a process that exits and
  is reaped between the check's death and the supervisor's sweep is simply gone (harmless); the
  supervisor cannot constrain what the check does *while it runs*.
- **Non-Linux / no C compiler:** fallback mode ("process-group-only") — process-group kill plus the
  100 ms `/proc` tracker; detached descendants that outlive a check may survive. The receipt says
  which mode was used (`runner.processCleanup`) and adds a limitation line in fallback mode.
- **Verifier death:** `SIGINT`/`SIGTERM` are handled and tested. If the verifier is `SIGKILL`ed
  mid-run under the supervisor, the supervisor's backstop timeout still terminates the check and
  sweeps (tested). In fallback mode, children are left to end on their own.

## What would move the boundary

Real isolation needs OS primitives this project does not use yet: user/PID namespaces, cgroups,
seccomp, or a container runtime (bubblewrap was evaluated; see ROADMAP.md and the isolation research
in docs/security-findings.md). Until one is designed, implemented and tested, the boundary above is
the whole truth, and every document repeats it.
