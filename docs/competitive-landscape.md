# Competitive landscape

Researched 2026-12-22 from public pages. This is a quick survey, not a market map or a legal trademark search. Descriptions summarise what each project says about itself; none was installed or tested.

## The name "PatchProof" is taken in this category

| Project | What it says it does | Difference from this project |
| --- | --- | --- |
| [patchproof.dev](https://patchproof.dev/) | Deterministic checks on your own runner, evidence-backed verdicts, redacted logs, `.patchproof.yml`; hosted control plane, source-only early access | Very close to the original brief |
| [JayadityaVetsa/PatchProof](https://github.com/jayadityavetsa/patchproof) (npm, scoped) | Shows changed regression tests failing before a fix and passing after | Proves test value; we do not |
| [patchproof on PyPI](https://pypi.org/project/patchproof/) | Offline risk rules over a diff, JSON/Markdown/SARIF | Analyses the diff; says it does not replace tests |
| [taneemishere/patchproof](https://github.com/taneemishere/patchproof) | Gates and controller for agent repair loops | Drives repair; we only verify |
| [nickharris808/patchproof](https://github.com/nickharris808/patchproof) | Solver-backed proof that a fix blocks a whole defect class | Formal methods, different problem |

`npm` `patchproof`, PyPI `patchproof` and the GitHub user `patchproof` all exist. A UK company and other sites also use the name. So it was not used.

## Close competitors under other names

| Project | What it says it does |
| --- | --- |
| [ProofRun](https://github.com/yebiguo/ProofRun) | Local receipts of which checks ran against the current code; marks them stale after edits; tamper evidence |
| [agent-countercheck](https://pypi.org/project/agent-countercheck/) | Re-runs checks taken from the base revision in a clean sandboxed copy; sealed receipt |
| [trustbut](https://github.com/isAlmogK/trustbut) | Receipts checking whether an agent's change is actually proven; several languages |
| [Proofrail](https://github.com/DrDeese/Proofrail) | Compares an agent's claims with a commit range and evidence |
| [countersign-cli](https://pypi.org/project/countersign-cli/) | Scans for unfinished work, runs claims, hash-chained log, GitHub App |
| [@agent-receipt/cli](https://www.npmjs.com/package/@agent-receipt/cli) | Records prompt, diff and risk flags per agent session |

Seen in search results but not read: qedseal-cli, show-receipts, openshard, verieffect, diffdocket, PaititeResearch/diffwitness.

## Added 2026-12-25

| Project | What it says it does |
| --- | --- |
| [isitdone](https://github.com/raimondasl/isitdone) | Stop hook for many agents that runs the checks, scans for weakened tests, signed tree-bound receipt, GitHub Action |
| [show-your-work](https://github.com/dheerajjha/show-your-work) | Compares the agent's final message with what ran; reports zero-test runs |
| [alibi](https://github.com/codegobrrrr9/alibi) | Wraps test commands, receipts bound to the working tree, `STALE` verdict |
| [show-receipts](https://github.com/TanbirRamim/show-receipts) | Stop hook that looks for a matching run in the transcript |

These overlap with `status`, the hook and the `tests.*` findings. isitdone in
particular supports more agents and more languages. What remains specific here:
a published, strict receipt schema with explicit non-pass states, checks from
the base revision, commands run without an implicit shell under a supervisor,
and an HTML receipt.

## Is our wedge different?

**Not materially, today.** Deterministic local checks plus a receipt is an established idea. agent-countercheck in particular offers sandboxing and base-revision policy, which is stronger anti-tampering than ours.

What this implementation does carefully: a published strict receipt schema, explicit non-pass states, a change manifest covering committed, staged, unstaged and untracked files, and detection of the tree changing during a run. These are quality properties, not a moat.

Recommendation before any public launch: try agent-countercheck and ProofRun on real repositories. Then either contribute to one, or pick a narrow wedge, for example a tool-neutral receipt format with a validator that others can emit, or baseline-versus-candidate check comparison.

## Internal name: `checkdocket`

Re-verified 2026-12-22 (pre-release phase): GitHub repository-name search returns 0 results; no
GitHub user or org `checkdocket`; npm and PyPI return 404 (name free); `checkdocket.dev`,
`.com`, `.io`, `.org` have no DNS records, and Verisign RDAP reports `checkdocket.com` unregistered;
web search surfaces only generic "docket" (court) results, no product collisions. Trademark
databases (USPTO TESS, EUIPO, WIPO Global Brand DB) require interactive search and were not queried
programmatically — a manual search is a prerequisite before any public launch. That does not clear
the name legally. Rejected candidates with existing uses: `changewitness`, `diffwitness`,
`verislip`, `proofslip`, `receiptrun`, `diffdocket`. Nothing was registered.
