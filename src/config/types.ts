export interface CheckConfig {
  id: string;
  name: string;
  executable: string;
  args: string[];
  workingDirectory: string;
  required: boolean;
  timeoutSeconds: number;
  passEnv: string[];
}

export interface ChangePolicy {
  sensitivePathPatterns: string[];
  exceptions: string[];
  onSensitive: "fail" | "warn";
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
