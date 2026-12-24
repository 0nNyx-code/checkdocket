# Trust boundary of `--execute`

## What `--execute` means, exactly

`checkdocket verify --execute` runs the commands listed in the configuration file as the same user,
on the same machine, with the same permissions as the person who typed the command. **This is not a
sandbox.** The words "verified", "receipt" and "PASS" never imply isolation.

## Inside the boundary (enforced by the tool)

- Nothing runs unless `--execute` is given. Without it, every check is `SKIPPED` and the verdict is
  `INCOMPLETE`.
- Only the configured `executable` + `args` run, spawned with `shell: false`; metacharacters in arguments are literal. Executables are **strictly validated** before spawn: a valid ELF binary for this host (magic, class, version, `e_type`, `e_machine` vs. the architecture) or a `#!` shebang script with a non-empty interpreter; everything else — including ELF-magic-only fakes (truncated, corrupted, wrong-architecture, or ELF magic followed by a shell payload) — is `BLOCKED`. This addresses glibc's `execvp` ENOEXEC fallback, which would otherwise run an `ENOEXEC`-rejected file's raw contents through `/bin/sh`; magic bytes alone do not establish validity (phase 3.4 review R1-1). A shebang script *is* interpreted by its shebang's interpreter (commonly a shell) — explicit and intended; the hidden fallback is what is refused. Under supervision the check is executed without `execvp` at all (the supervisor `fexecve()`s the descriptor it validated); validation is nevertheless **not atomic with execution** — see the residual race below (R1-2).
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
  used, each check runs under `cd-supervisor`, which marks itself `PR_SET_CHILD_SUBREAPER`. Orphaned
  descendants of the check (setsid sessions, double-fork daemons) are reparented to the supervisor
  instead of init; when the check exits, the supervisor SIGKILLs and reaps exactly those reparented
  processes — attribution is by parent pid alone, never by name — then exits. The supervisor handles
  SIGTERM, SIGINT, SIGHUP and SIGQUIT (forward to the command's group, escalate after 0.8 s, sweep,
  exit); uncatchable termination (SIGKILL, crashes) cannot be handled. A backstop timeout (check
  timeout + 2 s, exit code 124) enforces the limit if the verifier itself dies. "Used" means the
  binary passed the gates: it exists and is executable, it passes **strict ELF validation** (a
  magic-only fake would be shell-wrapped by glibc's execvp fallback on unsupervised spawn paths),
  and a **runtime probe** confirms the binary actually behaves like a supervisor on this host.
  The probe command must (1) orphan a uniquely-named marker, (2) leave a filesystem side effect
  proving it ran, and (3) exit with the distinctive status 42, which the supervisor must propagate;
  if any observation fails — or the marker survives the supervisor's exit, so reparenting is faked
  or blocked — the supervisor is not used (hardened in phase 3.5, R4-1: a do-nothing fake, or one
  that merely hard-codes the expected status, fails the probe). The probe establishes **behavior,
  not trust**: whoever can write the supervisor path can imitate all three observations, and
  nothing here authenticates the binary's origin against a same-user attacker — that would require
  OS-level isolation. The supervisor is either the binary built into the repository tree or one
  compiled on demand from the packaged `src/executor/supervisor.c` for the current host and cached
  (phase 3.5, R5-1; cache hardening in phase 3.6.1 — see the cache bullet below). Residuals: the
  verifier-side `/proc` tracker still samples every 100 ms and can
  miss a descendant forked between samples in fallback mode; a process that exits and is reaped
  between the check's death and the supervisor's sweep is simply gone (harmless); the supervisor
  cannot constrain what the check does *while it runs*; and **a hostile check can kill the supervisor
  (it knows its own parent pid) — then neither the sweep nor the backstop exists.** In that case the
  receipt records a `run.supervisor-killed` finding (severity `incomplete`, verdict never PASS) and
  cleanup cannot be claimed. This is inside the no-sandbox boundary: a check with full user
  permissions can do the same to the verifier. Same-user cleanup can never be robust against
  same-user hostile code without OS isolation (namespaces/containers).
- **Fallback mode ("process-group-only"):** non-Linux, no C compiler (the on-demand supervisor
  build is then impossible), an unusable or unsafe supervisor cache location or entry (phase
  3.6.1: read-only or non-creatable cache directory, group/other-writable or foreign-owned cache
  location or binary, a non-empty directory at the cache-entry path — these degrade to an honest
  fallback with a receipt instead of aborting the run), `CHECKDOCKET_NO_SUPERVISOR=1`, a failed
  strict supervisor validation, a failed on-demand build, or a failed runtime subreaper probe.
  Process-group kill plus the 100 ms `/proc` tracker; detached descendants that outlive a check
  may survive. The receipt says which mode ran (`runner.processCleanup`) and the limitation line
  carries the concrete reason (filesystem errors keep their errno but redact absolute verifier
  paths).
- **Supervisor cache integrity (phase 3.6.1):** the on-demand build cache
  (`~/.cache/checkdocket`, or `CHECKDOCKET_CACHE_DIR`; a relative override resolves against the
  cwd — keep it absolute and outside the repository under verification, since a cache write inside
  it trips `subject.changed-during-run`) is only usable when it passes all of:
  - the cache root is a real directory, owned by the current user, and not group/other-writable
    (directories checkdocket creates are `0700`; an operator-owned directory that is unsafe is
    refused, never silently `chmod`ed);
  - the entry is a regular file owned by the current user, with the owner execute bit set and no
    group/other write bits. Binaries checkdocket compiles are explicitly `chmod 0755` — the result
    does not depend on the process umask (a `umask 000` host still yields `0755`, not `0777`);
  - the entry passes strict ELF validation and the runtime behavior probe, and is re-validated
    after install and immediately before execution;
  - symlinks at the entry path are treated as a redirected cache (the link is removed — its target
    is preserved — and a real binary is built); an empty directory there is removed with a
    non-recursive `rmdir` and rebuilt; a **non-empty** directory is never deleted (checkdocket
    performs no recursive deletion in the cache tier) and degrades to an honest fallback.
  Compilation goes to a unique temporary name and is installed with an atomic `rename` only on
  success, so concurrent first-use builds and interrupted compilations cannot install or execute a
  partial binary; stale `*.tmp` files (older than an hour) are swept opportunistically. The cache
  key is the SHA-256 of the packaged `supervisor.c`, so the entry always corresponds to the actual
  shipped source (build flags are not part of the key — a change to them requires a manual cache
  cleanup or a new `CHECKDOCKET_CACHE_DIR`). **Scope of these checks:** they are POSIX permission
  semantics protecting against other local users and misconfiguration on the Linux-only cleanup
  tier; on non-POSIX platforms the tier is not reached at all (non-Linux ⇒ `process-group-only`),
  and nothing here claims protection against an attacker with unrestricted access as the same user
  — such an attacker can rewrite the cache, the CLI, or the verifier directly (no-sandbox
  boundary, above). The behavior probe remains a behavior check, not an authenticity check.
- **Executable validation vs. execution (R1-2 residual race):** the strict format gate runs before
  the spawn, on a path. Under supervision the window is closed — the supervisor opens the file,
  validates the format through that same descriptor and `fexecve()`s it, so what was validated is
  byte-for-byte what the kernel executes (a shebang *interpreter* is still resolved by the kernel
  at exec time, and PATH candidates are searched by path before the winning descriptor is opened).
  In unsupervised fallback mode libuv spawns by path via `execvp`, so a file replaced between
  validation and spawn could in principle be `ENOEXEC`-rejected and then shell-wrapped; strict
  validation narrows this window but cannot close it from userspace. Do not read pre-spawn
  validation as atomic execution verification.
- **Verifier death:** `SIGINT`, `SIGTERM`, `SIGHUP` and `SIGQUIT` are handled and tested: the run
  stops gracefully, a receipt is written (the `run.interrupted` finding names the initiating
  signal) and the CLI exits 3. No guarantee is made for other signals. If the verifier is
  `SIGKILL`ed (or stalls) mid-run under the supervisor, the backstop timeout still terminates the
  check and sweeps, and the supervisor exits 124 (tested); the verifier's scratch directory leaks
  in that case (documented). In fallback mode, children are left to end on their own. If the
  *supervisor* itself dies by a signal, the receipt records `run.supervisor-killed` and no cleanup
  claim is made.

## What would move the boundary

Real isolation needs OS primitives this project does not use yet: user/PID namespaces, cgroups,
seccomp, or a container runtime (bubblewrap was evaluated; see ROADMAP.md and the isolation research
in docs/security-findings.md). Until one is designed, implemented and tested, the boundary above is
the whole truth, and every document repeats it.
