import type { CheckResult, Finding, Receipt } from "./types.js";

/** "41 tests, 1 skipped", or "" when no runner output was recognised. */
export function summarizeTests(checks: readonly Pick<CheckResult, "tests">[]): string {
  const known = checks.flatMap((c) => (c.tests ? [c.tests] : []));
  if (known.length === 0) return "";
  const sum = (key: "passed" | "failed" | "skipped") => known.reduce((n, t) => n + t[key], 0);
  const ran = sum("passed") + sum("failed");
  const parts = [`${ran} test${ran === 1 ? "" : "s"}`];
  if (sum("failed") > 0) parts.push(`${sum("failed")} failed`);
  if (sum("skipped") > 0) parts.push(`${sum("skipped")} skipped`);
  return parts.join(", ");
}

export function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

/** What the result cell of a check says, in every human format. */
export function outcome(check: CheckResult): string {
  if (check.status === "PASS") return summarizeTests([check]) || "exit 0";
  if (check.status === "FAIL" && check.tests && check.tests.failed > 0) return summarizeTests([check]);
  return check.reason ?? check.status.toLowerCase();
}

/** One sentence under the verdict. */
export function verdictLine({ run, checks, findings }: Receipt): string {
  if (!run.executionRequested) return "No commands were run.";
  const required = checks.filter((c) => c.required);
  const passed = required.filter((c) => c.status === "PASS").length;
  // Never "2 of 2 passed" next to a verdict that says otherwise.
  if (run.verdict !== "PASS" && passed === required.length && passed > 0) {
    const cause = byWeight(findings)[0];
    if (cause) return `Commands exited 0, but see ${cause.ruleId}.`;
  }
  return `${passed} of ${required.length} required checks passed.`;
}

const WEIGHT: Record<Finding["severity"], number> = { error: 0, fail: 1, incomplete: 2, warning: 3, info: 4 };

/** Findings that decide the verdict come first. */
export const byWeight = (findings: readonly Finding[]) =>
  [...findings].sort((a, b) => WEIGHT[a.severity] - WEIGHT[b.severity]);

/** The word people see. A command that exited 0 without evidence is not shown as a plain PASS. */
export function label(check: CheckResult): string {
  if (check.status !== "PASS" || !check.tests) return check.status;
  if (check.tests.failed > 0) return "DOUBTFUL";
  return check.tests.passed === 0 ? "NO TESTS" : "PASS";
}

/** The single most useful next step. */
export function nextStep(receipt: Receipt): string | null {
  const rules = new Set(receipt.findings.map((f) => f.ruleId));
  if (!receipt.run.executionRequested) return "checkdocket verify --execute   runs the configured checks";
  if (rules.has("check.no-tests-ran")) return "Fix the test path or filter, or set allowNoTests: true";
  if (rules.has("subject.changed-during-run")) return "Add generated files to .gitignore, then verify again";
  if (receipt.run.verdict === "PASS") return "checkdocket report --format pr   gives a summary for the pull request";
  if (receipt.run.verdict === "FAIL") return "checkdocket report   shows the output of what failed";
  return null;
}
