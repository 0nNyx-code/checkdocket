import { byWeight, duration, label, outcome, verdictLine } from "../receipts/summary.js";
import type { Receipt } from "../receipts/types.js";
import { code } from "./markdown.js";

/** A short summary to paste into a pull request; `markdown` is the full report. */
export function renderPr(receipt: Receipt): string {
  const { run, subject, policy, checks, findings, tool } = receipt;
  const again = `checkdocket verify --base ${subject.baseRef}${policy.source === "base" ? " --config-from base" : ""} --execute`;
  const out = [
    `### checkdocket: ${run.verdict}`,
    "",
    verdictLine(receipt),
    "",
    "| Check | Status | Result | Time |",
    "| --- | --- | --- | --- |",
    ...checks.map(
      (c) =>
        `| ${code(c.id)}${c.required ? "" : " (optional)"} | ${label(c)} | ${code(outcome(c))} | ${c.startedAt ? duration(c.durationMs) : "-"} |`,
    ),
    "",
  ];
  if (findings.length > 0) {
    out.push("**Worth a look**", "");
    for (const f of byWeight(findings).slice(0, 15))
      out.push(`- ${f.path ? `${code(f.path)}: ` : ""}${code(f.message)}`);
    if (findings.length > 15) out.push(`- and ${findings.length - 15} more in the full report`);
    out.push("");
  }
  out.push(
    "<details><summary>What was checked</summary>",
    "",
    `- ${subject.changedFiles.length} changed files since ${code(subject.baseRef)} (merge base ${code(subject.mergeBase?.slice(0, 12) ?? "unknown")})`,
    `- Head ${code(subject.headCommit?.slice(0, 12) ?? "unknown")}${subject.dirty ? ", **plus changes that were not committed**" : ""}`,
    `- Diff SHA-256 ${code(subject.diffSha256 ?? "unknown")}`,
    `- Config ${code(policy.path)}, ${policy.source === "base" ? "as it was before this change" : "as edited in this change"}`,
    `- Reproduce with ${code(again)}`,
    "",
    "</details>",
    "",
    `<sub>${tool.name} ${tool.version}. Covers these checks only; it does not show the change is correct. Receipts are not signed, so re-run it if in doubt.</sub>`,
    "",
  );
  return out.join("\n");
}
