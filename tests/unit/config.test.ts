import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, parseConfig } from "../../src/config/load.js";
import { starterConfig } from "../../src/config/starter.js";

const base = (check = "") => `schemaVersion: 1
project: { name: x }
verification:
  checks:
    - id: a
      name: A
      executable: node
      args: ["-v"]
${check}`;

const rejects = (yaml: string, needle: RegExp) =>
  assert.throws(
    () => parseConfig(yaml, "cfg.yml"),
    (e: unknown) => {
      assert.ok(e instanceof ConfigError);
      assert.match(e.message, needle);
      assert.match(e.message, /cfg\.yml/);
      return true;
    },
  );

test("valid config gets safe defaults", () => {
  const cfg = parseConfig(base(), "cfg.yml");
  assert.equal(cfg.verification.defaultBase, "origin/main");
  assert.equal(cfg.verification.maxRunSeconds, 900);
  const check = cfg.verification.checks[0];
  assert.equal(check?.required, true);
  assert.equal(check?.timeoutSeconds, 300);
  assert.equal(check?.workingDirectory, ".");
  assert.deepEqual(check?.passEnv, []);
});

test("starter config is valid", () => {
  parseConfig(starterConfig("demo: # x", "origin/main", []), "starter.yml");
});

test("invalid configs name the field", () => {
  rejects("schemaVersion: 2\nproject: {name: x}\nverification: {checks: []}", /schemaVersion/);
  rejects(base("      shell: true"), /verification\.checks\.0.*shell/);
  rejects(base("      timeoutSeconds: 999999"), /timeoutSeconds/);
  rejects(base("      workingDirectory: ../outside"), /workingDirectory/);
  rejects(base("      workingDirectory: /etc"), /workingDirectory/);
  rejects(base("      passEnv: ['BAD NAME']"), /passEnv/);
  rejects(`${base()}\n    - {id: a, name: B, executable: node}`, /duplicate check id/);
  rejects("a: [unclosed", /YAML/);
  rejects(`${base()}\nproject: {name: y}`, /YAML/);
});

test("oversized config is refused", () => {
  rejects(`#${"x".repeat(300_000)}`, /too large/);
});
