# Roadmap

Not implemented unless marked DONE. Order follows user need, not ambition.

1. Publishing decisions: public name, repository, private vulnerability reporting.
2. DONE (`action.yml`): GitHub Action calling the same core: `pull_request` only, read-only token, no secrets, `--config-from base`, receipt uploaded as an artifact.
3. DONE for Claude Code and Codex (docs/agents.md); not yet tried in a live session. Short usage instructions for coding agents, written against each vendor's current documentation.
4. Signed or externally anchored receipts.
5. Baseline-versus-candidate comparison of check results.
6. A compact failure packet for agents.
7. Isolation stronger than process cleanup. DONE (partial): the subreaper supervisor (2026-12-23)
   covers orphaned-descendant cleanup and verifier-death backstop on Linux. Remaining research, done
   2026-12-22 on the development server:
   user namespaces are not permitted in this container (`unshare --user` -> EPERM), no writable
   cgroup v2 tree, bubblewrap not installed. Options to evaluate next, in order of honesty:
   (a) run checks under `bwrap`/`podman` when available and detectable, (b) cgroup v2 delegation
   on hosts that allow it, (c) `PR_SET_PDEATHSIG` via a small launcher for the verifier-death case.
   None is implemented; until one is, docs/trust-boundary.md is the complete truth.
8. macOS testing.
9. Supervisor cache hardening: DONE (phase 3.6.1, 2026-12-24) — permission/ownership validation,
   umask-independent binary modes, safe entry recovery (no recursive deletion), honest fallbacks
   for unusable cache locations. See docs/phase-3.6.1-remediation-report.md.
