# Using checkdocket with a coding agent

```bash
checkdocket init --agent claude   # .claude/settings.json
checkdocket init --agent codex    # .codex/hooks.json (Codex asks you to trust it: /hooks)
```

This adds one "Stop" hook next to whatever is already in the file. `checkdocket`
must be on the agent's `PATH`. The file is part of your repository, so the hook
applies to everyone who works in it.

## What the hook does

When the agent is about to end its turn, `checkdocket hook stop` lets it, unless
all of these hold:

1. its last message claims something is done, fixed or passing (English and
   Indonesian phrases; `--always` skips this test),
2. the code differs from the base, and
3. there is no `PASS` receipt for the code **as it is now**.

Then the agent gets one message naming the gap, for example:

> checkdocket: you are finishing, but the last receipt (PASS) is stale:
> "src/cart.js" changed after the checks ran. Run `checkdocket verify --execute`, ...

It is sent back at most once per turn. No config, no repository, bad input or an
internal error all let the turn end.

By default the hook runs **no** project command. To have it run the checks itself
when no fresh receipt exists, edit the command to
`checkdocket hook stop --execute` and raise `timeout` (seconds) above your
slowest check. An unchanged tree is never checked twice.

## By hand, in any setup

Exchange format: the hook reads the agent's JSON on stdin (`cwd`,
`stop_hook_active`, `last_assistant_message`, `background_tasks`) and prints
`{}` or `{"decision":"block","reason":"..."}`. This follows the published
documentation of [Claude Code](https://code.claude.com/docs/en/hooks#stop) and
[Codex](https://developers.openai.com/codex/hooks), read on 2026-12-25. It is
covered by tests that feed it that JSON; it has not been tried in a live session
of either.

For an agent without hooks, put this in its instructions file:

```text
Before saying work is done, run `checkdocket verify --execute` after your last
edit and quote the verdict. If `checkdocket status` is not FRESH PASS, say what
is unverified. Do not skip, delete or weaken tests to get a PASS.
```

This guards against honest mistakes. An agent that can edit settings can remove
the hook, so gate merges in CI: [github-action.md](github-action.md).
