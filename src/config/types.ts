export interface CheckConfig {
  id: string;
  name: string;
  executable: string;
  args: string[];
  workingDirectory: string;
  required: boolean;
  timeoutSeconds: number;
  passEnv: string[];
  /** Accept a zero-test run of this check as evidence. */
  allowNoTests: boolean;
}

export interface ChangePolicy {
  sensitivePathPatterns: string[];
  exceptions: string[];
  onSensitive: "fail" | "warn";
  onTestWeakening: "fail" | "warn" | "off";
}

export interface Config {
  schemaVersion: 1;
  project: { name: string };
  verification: {
    defaultBase: string;
    maxRunSeconds: number;
    maxOutputBytes: number;
    retainFullLogs: boolean;
    checks: CheckConfig[];
  };
  changePolicy: ChangePolicy;
}
