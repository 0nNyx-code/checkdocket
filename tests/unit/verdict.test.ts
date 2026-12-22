import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckStatus, Finding } from "../../src/receipts/types.js";
import { computeVerdict, EXIT_CODES } from "../../src/receipts/verdict.js";

const c = (status: CheckStatus, required = true) => ({ status, required });
const f = (severity: Finding["severity"]): Finding => ({ ruleId: "t", severity, message: "m" });

test("PASS only when every required check passed", () => {
  assert.equal(computeVerdict([c("PASS"), c("PASS")], []), "PASS");
});

test("verdict table", () => {
  assert.equal(computeVerdict([c("FAIL")], []), "FAIL");
  assert.equal(computeVerdict([c("TIMEOUT")], []), "FAIL");
  assert.equal(computeVerdict([c("BLOCKED")], []), "BLOCKED");
  assert.equal(computeVerdict([c("SKIPPED")], []), "INCOMPLETE");
  assert.equal(computeVerdict([c("ERROR")], []), "INCOMPLETE");
  assert.equal(computeVerdict([c("PASS")], [f("fail")]), "FAIL");
  assert.equal(computeVerdict([c("PASS")], [f("incomplete")]), "INCOMPLETE");
  assert.equal(computeVerdict([c("PASS")], [f("error")]), "ERROR");
  assert.equal(computeVerdict([c("PASS")], [f("warning")]), "PASS");
});

test("optional failures do not flip the verdict", () => {
  assert.equal(computeVerdict([c("PASS"), c("FAIL", false)], []), "PASS");
});

test("no required check is never a vacuous PASS", () => {
  assert.equal(computeVerdict([], []), "INCOMPLETE");
  assert.equal(computeVerdict([c("PASS", false)], []), "INCOMPLETE");
});

test("failure outranks blocked and incomplete", () => {
  assert.equal(computeVerdict([c("SKIPPED"), c("BLOCKED"), c("FAIL")], []), "FAIL");
});

test("exit code contract", () => {
  assert.deepEqual(EXIT_CODES, { PASS: 0, FAIL: 1, USAGE: 2, INCOMPLETE: 3, BLOCKED: 4, ERROR: 5 });
});
