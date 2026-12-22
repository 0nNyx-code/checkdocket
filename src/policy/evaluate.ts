import type { ChangePolicy } from "../config/types.js";
import type { Finding } from "../receipts/types.js";
import { globToRegExp } from "./glob.js";

export function evaluatePolicy(policy: ChangePolicy, changedPaths: readonly string[]): Finding[] {
  const sensitive = policy.sensitivePathPatterns.map((p) => ({ pattern: p, re: globToRegExp(p) }));
  const exceptions = policy.exceptions.map(globToRegExp);
  const findings: Finding[] = [];
  for (const path of changedPaths) {
    const hit = sensitive.find((s) => s.re.test(path));
    if (!hit || exceptions.some((e) => e.test(path))) continue;
    findings.push({
      ruleId: "policy.sensitive-path",
      severity: policy.onSensitive === "fail" ? "fail" : "warning",
      message: `Changed path matches sensitive pattern "${hit.pattern}"`,
      path,
    });
  }
  return findings;
}
