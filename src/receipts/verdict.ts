import type { CheckResult, Finding, Verdict } from "./types.js";

export const EXIT_CODES = { PASS: 0, FAIL: 1, USAGE: 2, INCOMPLETE: 3, BLOCKED: 4, ERROR: 5 } as const;

/** Deterministic precedence: ERROR > FAIL > BLOCKED > INCOMPLETE > PASS. */
export function computeVerdict(
  checks: readonly Pick<CheckResult, "status" | "required">[],
  findings: readonly Finding[],
): Verdict {
  const required = checks.filter((c) => c.required);
  const finding = (severity: Finding["severity"]) => findings.some((f) => f.severity === severity);
  const check = (...statuses: CheckResult["status"][]) => required.some((c) => statuses.includes(c.status));

  if (finding("error")) return "ERROR";
  if (finding("fail") || check("FAIL", "TIMEOUT")) return "FAIL";
  if (check("BLOCKED")) return "BLOCKED";
  if (finding("incomplete") || required.length === 0 || check("SKIPPED", "ERROR")) return "INCOMPLETE";
  return "PASS";
}
