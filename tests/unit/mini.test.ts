import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMini } from "../../src/reporters/mini.js";

test("narrow view fits 36 columns and never shows a stale PASS", () => {
  const receipt = {
    run: { verdict: "PASS" },
    checks: [{ id: "a-very-long-check-name-".repeat(4), required: true, status: "PASS" }],
    findings: [],
  } as never;
  const stale = { state: "STALE", detail: "", changedSince: [], headMoved: false } as never;
  const out = renderMini(receipt, { color: false, unicode: true }, 36, stale, 2);
  assert.match(out, /S T A L E/);
  assert.doesNotMatch(out, /P A S S/);
  assert.match(out, /2 commit\(s\) not pushed/);
  for (const line of out.split("\n")) assert.ok([...line].length <= 36, line);
});
