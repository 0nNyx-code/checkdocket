import assert from "node:assert/strict";
import { test } from "node:test";
import { countTests } from "../../src/evidence/testCounts.js";

const stream = (excerpt: string, truncated = false) => ({ excerpt, bytes: excerpt.length, truncated, sha256: "0" });
const counts = (text: string) => {
  const t = countTests(stream(text), null);
  return t && [t.runner, t.passed, t.failed, t.skipped];
};
const node = (p: string, tests: number, pass: number, fail: number, skipped: number) =>
  [
    ["tests", tests],
    ["suites", 0],
    ["pass", pass],
    ["fail", fail],
    ["cancelled", 0],
    ["skipped", skipped],
    ["todo", 0],
    ["duration_ms", 2.27],
  ]
    .map(([k, v]) => `${p} ${k} ${v}`)
    .join("\n");

// Every sample below is copied from the real runner (versions in docs/real-world-problems.md).
const SAMPLES: [string, string, (string | number)[] | null][] = [
  ["node, glob matched nothing", node("ℹ", 0, 0, 0, 0), ["node:test", 0, 0, 0]],
  ["node, one passed one skipped", node("ℹ", 2, 1, 0, 1), ["node:test", 1, 0, 1]],
  ["node, TAP", `1..2\n${node("#", 2, 1, 0, 1)}`, ["node:test", 1, 0, 1]],
  ["jest --passWithNoTests", "No tests found, exiting with code 0", ["jest", 0, 0, 0]],
  [
    "jest",
    "Test Suites: 1 passed, 1 total\nTests:       1 skipped, 1 passed, 2 total\nSnapshots:   0 total",
    ["jest", 1, 0, 1],
  ],
  ["jest, all skipped", "Test Suites: 1 skipped, 0 of 1 total\nTests:       1 skipped, 1 total", ["jest", 0, 0, 1]],
  ["vitest --passWithNoTests", "No test files found, exiting with code 0\n\nfilter: nomatch", ["vitest", 0, 0, 0]],
  [
    "vitest",
    " Test Files  1 passed (1)\n      Tests  1 passed | 1 skipped (2)\n   Start at  06:15:19",
    ["vitest", 1, 0, 1],
  ],
  ["vitest, all skipped", " Test Files  1 skipped (1)\n      Tests  1 skipped (1)", ["vitest", 0, 0, 1]],
  ["mocha", "\n  1 passing (1ms)\n  1 pending\n", ["mocha", 1, 0, 1]],
  ["mocha --grep matched nothing", "\n  0 passing (0ms)\n", ["mocha", 0, 0, 0]],
  ["pytest", "========================= 1 passed, 1 skipped in 0.00s =========================", ["pytest", 1, 0, 1]],
  ["pytest -q", ".s     [100%]\n1 passed, 1 skipped in 0.00s", ["pytest", 1, 0, 1]],
  [
    "pytest, all skipped",
    "============================== 1 skipped in 0.00s ==============================",
    ["pytest", 0, 0, 1],
  ],
  ["pytest, long run", "===== 2 failed, 3 passed, 1 warning in 75.10s (0:01:15) =====", ["pytest", 3, 2, 0]],
  ["unittest, nothing found", "Ran 0 tests in 0.000s\n\nNO TESTS RAN", ["unittest", 0, 0, 0]],
  ["unittest", "Ran 4 tests in 0.001s\n\nFAILED (failures=1, skipped=1)", ["unittest", 2, 1, 1]],
  ["go, no test files", "?   \tx/none\t[no test files]", ["go", 0, 0, 0]],
  ["go -run matched nothing", "ok  \tx/ok\t0.002s [no tests to run]", ["go", 0, 0, 0]],
  ["go, some packages without tests: total unknown", "?   \tx/none\t[no test files]\nok  \tx/ok\t0.003s", null],
  ["go, cached", "ok  \tx/ok\t(cached)", null],
  [
    "cargo, filter matched nothing",
    "running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 1 filtered out; finished in 0.00s",
    ["cargo", 0, 0, 1],
  ],
  [
    "cargo, unit tests and empty doc-tests",
    "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n\n   Doc-tests x\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s",
    ["cargo", 1, 0, 0],
  ],
  ["a linter is not a test runner", "Checked 48 files in 23ms. No fixes applied.", null],
  ["prose about tests", "We ran 0 tests today. 0 passing thoughts.", null],
  ["empty", "", null],
];

for (const [name, text, expected] of SAMPLES) test(`counts: ${name}`, () => assert.deepEqual(counts(text), expected));

test("two runners in one check are added up", () => {
  assert.deepEqual(counts(`${node("ℹ", 0, 0, 0, 0)}\n3 passed in 0.10s`), ["node:test+pytest", 3, 0, 0]);
});

test("a truncated stream is unknown, never zero", () => {
  assert.equal(countTests(stream(node("ℹ", 0, 0, 0, 0), true), null), null);
  assert.equal(countTests(stream(node("ℹ", 0, 0, 0, 0)), stream("x", true)), null);
});
