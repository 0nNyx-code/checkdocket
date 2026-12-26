import type { DetectedCheck } from "./detect.js";

const FALLBACK: DetectedCheck = {
  id: "unit-tests",
  name: "Unit tests",
  executable: "npm",
  args: ["test"],
  from: "placeholder",
};

/** JSON strings are valid YAML double-quoted scalars. */
const q = (value: string) => JSON.stringify(value);

export function starterConfig(name: string, base: string, checks: readonly DetectedCheck[]): string {
  const list = checks.length > 0 ? checks : [FALLBACK];
  const note =
    checks.length > 0 ? "" : "    # Nothing was detected. Replace this with your project's own test command.\n";
  return `# checkdocket configuration.
# WARNING: this file is executable policy. "checkdocket verify --execute" runs
# the commands below with your user's permissions. Review changes to it.
schemaVersion: 1

project:
  name: ${q(name)}

verification:
  defaultBase: ${q(base)}   # the change is everything that differs from here
  maxRunSeconds: 900
  maxOutputBytes: 200000   # excerpt limit per output stream
  checks:
${note}${list
  .map(
    (c) => `    - id: ${c.id}
      name: ${q(c.name)}
      executable: ${q(c.executable)}   # a program, not a shell line
      args: [${c.args.map(q).join(", ")}]
      required: true
      timeoutSeconds: 300
${c.passEnv ? `      passEnv: [${c.passEnv.map(q).join(", ")}]   # this toolchain keeps its cache there\n` : ""}`,
  )
  .join("")}
changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail          # or: warn
  onTestWeakening: warn      # deleted, skipped or gutted tests. Or: fail, off
`;
}
