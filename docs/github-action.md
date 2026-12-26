# GitHub Action

The action runs `checkdocket verify --execute` on a pull request, writes the
receipt to the job summary and uploads it as JSON and HTML. The job fails unless
the verdict is `PASS`.

```yaml
# .github/workflows/checkdocket.yml
name: checkdocket
on: pull_request
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0              # the merge base is needed
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci                   # whatever your checks need
      - uses: 0nNyx-code/checkdocket@main   # pin a commit SHA for real use
```

| Input | Default | Meaning |
| --- | --- | --- |
| `base` | the pull request's target branch, else the default branch | Ref to compare with |
| `config-from` | `base` | Use the config from before the change, so a pull request cannot weaken its own checks. Set `worktree` for the pull request that introduces the config. |
| `working-directory` | `.` | Repository to verify |
| `artifact-name` | `checkdocket-receipt` | Empty uploads nothing |

Output: `verdict`.

**Use `pull_request`, never `pull_request_target`.** The checks execute code from
the pull request, and `pull_request_target` gives that code your secrets. There
is no sandbox. `config-from: base` pins the list of checks, not the scripts and
tests they call: `tests.*` findings point at changes to those.
