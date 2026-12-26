import { summarizeTests } from "../receipts/summary.js";
import type { CheckResult, Receipt } from "../receipts/types.js";

const MAX_LISTED_FILES = 50;
const MAX_EXCERPT_LINES = 40;

/** Untrusted text shown inline: one line, inside a code span that it cannot close. */
export function code(value: string): string {
  const line = value.replace(/[\r\n]+/g, " ").replaceAll("|", "\u00a6");
  const longest = Math.max(0, ...(line.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  return longest > 0 ? `${fence} ${line} ${fence}` : `\`${line}\``;
}

function block(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

function excerpt(check: CheckResult): string[] {
  const out: string[] = [];
  for (const name of ["stdout", "stderr"] as const) {
    const stream = check[name];
    if (!stream?.excerpt.trim()) continue;
    const lines = stream.excerpt.trimEnd().split("\n");
    const shown = lines.slice(-MAX_EXCERPT_LINES).join("\n").slice(-4000);
    const note = stream.truncated || shown.length < stream.excerpt.trimEnd().length ? ", shortened" : "";
    out.push(`${name} (${stream.bytes} bytes${note}):`, "", block(shown), "");
  }
  return out;
}

/** Renders only what the receipt says. */
export function renderMarkdown(receipt: Receipt): string {
  const { run, subject, policy, runner, checks, findings, limitations } = receipt;
  const passed = checks.filter((c) => c.status === "PASS").length;
  const out = [
    `# Verification receipt: ${run.verdict}`,
    "",
    `${passed} of ${checks.length} configured checks passed. ${run.executionRequested ? "" : "**No commands were executed.**"}`.trim(),
    "A verdict is about these checks only. It is not a claim that the change is correct or secure.",
    "",
    "## Subject",
    "",
    `- Repository: ${code(subject.repository)}`,
    `- Base: ${code(subject.baseRef)} at ${code(subject.baseCommit ?? "unknown")} (merge base ${code(subject.mergeBase ?? "unknown")})`,
    `- Head: ${code(subject.headCommit ?? "unknown")}${subject.dirty ? " **plus uncommitted changes**" : ""}`,
    `- Diff SHA-256: ${code(subject.diffSha256 ?? "unknown")}`,
    `- Config: ${code(policy.path)} from ${policy.source}, SHA-256 ${code(policy.sha256 ?? "unknown")}`,
    `- Runner: ${code(`${runner.os} ${runner.architecture}, ${runner.runtimeVersion}`)}`,
    `- Run: ${code(run.id)}, started ${run.startedAt}, ${run.durationMs} ms`,
    "",
    "## Checks",
    "",
    "| Status | Check | Required | Command | Exit | Tests | Duration | Reason |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...checks.map(
      (c) =>
        `| ${c.status} | ${code(c.id)} | ${c.required ? "yes" : "no"} | ${code(JSON.stringify([c.executable, ...c.args]))} | ${c.exitCode ?? "-"} | ${summarizeTests([c]) || "-"} | ${c.durationMs} ms | ${c.reason ? code(c.reason) : "-"} |`,
    ),
    "",
    "## Findings",
    "",
    ...(findings.length === 0
      ? ["None."]
      : findings.map(
          (f) => `- **${f.severity}** ${code(f.ruleId)}: ${code(f.message)}${f.path ? ` (${code(f.path)})` : ""}`,
        )),
    "",
  ];

  const failed = checks.filter((c) => c.status !== "PASS" && c.status !== "SKIPPED");
  if (failed.some((c) => excerpt(c).length > 0)) {
    out.push("## Output from checks that did not pass", "");
    for (const c of failed) if (excerpt(c).length > 0) out.push(`### ${code(c.id)}`, "", ...excerpt(c));
  }

  out.push(`## Changed files (${subject.changedFiles.length})`, "");
  for (const f of subject.changedFiles.slice(0, MAX_LISTED_FILES)) out.push(`- ${f.status}: ${code(f.path)}`);
  const rest = subject.changedFiles.length - MAX_LISTED_FILES;
  if (rest > 0) out.push(`- ... and ${rest} more (see the JSON receipt)`);
  out.push("", "## Not covered / limitations", "", ...limitations.map((l) => `- ${l}`), "");
  return out.join("\n");
}
