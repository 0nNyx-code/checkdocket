import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluatePolicy } from "../../src/policy/evaluate.js";
import { globToRegExp } from "../../src/policy/glob.js";

const m = (g: string, p: string) => globToRegExp(g).test(p);

test("glob semantics", () => {
  assert.ok(m("**/.env", ".env"));
  assert.ok(m("**/.env", "a/b/.env"));
  assert.ok(!m("**/.env", "a/.envrc"));
  assert.ok(m("**/.env.*", "x/.env.local"));
  assert.ok(m("**/*.pem", "certs/a.pem"));
  assert.ok(!m("*.pem", "certs/a.pem"));
  assert.ok(m("secrets/**", "secrets/a/b"));
  assert.ok(m("a/?.txt", "a/b.txt"));
  assert.ok(!m("a.b", "aXb"));
});

const policy = {
  sensitivePathPatterns: ["**/.env", "**/.env.*"],
  exceptions: ["**/.env.example"],
  onSensitive: "fail" as const,
  onTestWeakening: "off" as const,
};

test("sensitive change produces a finding with the configured severity", () => {
  const out = evaluatePolicy(policy, ["app/.env", "src/a.ts"]);
  assert.equal(out.length, 1);
  assert.equal(out[0]?.ruleId, "policy.sensitive-path");
  assert.equal(out[0]?.severity, "fail");
  assert.equal(out[0]?.path, "app/.env");
  assert.equal(evaluatePolicy({ ...policy, onSensitive: "warn" }, [".env"])[0]?.severity, "warning");
});

test("exceptions suppress the finding", () => {
  assert.deepEqual(evaluatePolicy(policy, [".env.example"]), []);
});
