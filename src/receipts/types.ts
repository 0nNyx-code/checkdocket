export type Verdict = "PASS" | "FAIL" | "BLOCKED" | "ERROR" | "INCOMPLETE";
export type CheckStatus = "PASS" | "FAIL" | "TIMEOUT" | "BLOCKED" | "SKIPPED" | "ERROR";

export interface Finding {
  ruleId: string;
  severity: "info" | "warning" | "incomplete" | "fail" | "error";
  message: string;
  path?: string;
}

export interface StreamEvidence {
  excerpt: string;
  bytes: number;
  truncated: boolean;
  sha256: string;
}

/** What a recognised test runner said it did. Absent when the output was not recognised. */
export interface TestCounts {
  runner: string;
  passed: number;
  failed: number;
  skipped: number;
}

export interface CheckResult {
  id: string;
  name: string;
  required: boolean;
  status: CheckStatus;
  executable: string;
  args: string[];
  workingDirectory: string;
  startedAt: string | null;
  durationMs: number;
  exitCode: number | null;
  signal: string | null;
  stdout: StreamEvidence | null;
  stderr: StreamEvidence | null;
  reason: string | null;
  logFiles: string[];
  tests?: TestCounts;
}

export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "deleted" | "reverted-in-worktree";
}

export interface Receipt {
  schemaVersion: 1;
  tool: { name: string; version: string };
  run: { id: string; startedAt: string; durationMs: number; executionRequested: boolean; verdict: Verdict };
  subject: {
    repository: string;
    baseRef: string;
    baseCommit: string | null;
    mergeBase: string | null;
    headCommit: string | null;
    dirty: boolean;
    diffSha256: string | null;
    changedFiles: ChangedFile[];
  };
  policy: { path: string; source: "worktree" | "base"; sha256: string | null };
  runner: {
    os: string;
    architecture: string;
    runtimeVersion: string;
    /** How process cleanup was performed. Optional in the v1 schema for older receipts. */
    processCleanup?: "subreaper-supervisor" | "process-group-only";
  };
  checks: CheckResult[];
  findings: Finding[];
  limitations: string[];
}
