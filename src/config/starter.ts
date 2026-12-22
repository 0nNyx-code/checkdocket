export const STARTER_CONFIG = `# checkdocket configuration.
# WARNING: this file is executable policy. "checkdocket verify --execute" runs
# the commands below with your user's permissions. Review changes to it.
schemaVersion: 1

project:
  name: example-project

verification:
  defaultBase: origin/main
  maxRunSeconds: 900
  maxOutputBytes: 200000   # excerpt limit per output stream
  checks:
    - id: unit-tests
      name: Unit tests
      executable: npm       # a program, not a shell line
      args: ["test"]
      required: true
      timeoutSeconds: 300

changePolicy:
  sensitivePathPatterns: ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"]
  exceptions: ["**/.env.example"]
  onSensitive: fail          # or: warn
`;
