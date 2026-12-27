import assert from "node:assert/strict";
import { test } from "node:test";
import type { Freshness } from "../../src/core/freshness.js";
import type { CheckResult, Receipt } from "../../src/receipts/types.js";
import { renderCard } from "../../src/reporters/card.js";
import { fingerprintArt } from "../../src/reporters/fingerprint.js";
import { renderHtml } from "../../src/reporters/html.js";
import { renderPr } from "../../src/reporters/pr.js";
import { detectStyle, fit, safeText, textWidth } from "../../src/utils/term.js";

const check = (over: Partial<CheckResult> = {}): CheckResult => ({
  id: "unit-tests",
  name: "Unit tests",
  required: true,
  status: "PASS",
  executable: "npm",
  args: ["test"],
  workingDirectory: ".",
  startedAt: "2026-12-25T00:00:00.000Z",
  durationMs: 1234,
  exitCode: 0,
  signal: null,
  stdout: null,
  stderr: null,
  reason: null,
  logFiles: [],
  ...over,
});
const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  schemaVersion: 1,
  tool: { name: "checkdocket", version: "0.0.0" },
  run: { id: "r", startedAt: "2026-12-25T00:00:00.000Z", durationMs: 99, executionRequested: true, verdict: "PASS" },
  subject: {
    repository: "demo",
    baseRef: "origin/main",
    baseCommit: "a".repeat(40),
    mergeBase: "a".repeat(40),
    headCommit: "b".repeat(40),
    dirty: true,
    diffSha256: "0123456789abcdef".repeat(4),
    changedFiles: [{ path: "a.js", status: "modified" }],
  },
  policy: { path: ".checkdocket.yml", source: "worktree", sha256: "c".repeat(64) },
  runner: { os: "linux 6", architecture: "x64", runtimeVersion: "node v24" },
  checks: [check({ tests: { runner: "node:test", passed: 41, failed: 0, skipped: 1 } })],
  findings: [],
  limitations: ["none"],
  ...over,
});
const PLAIN = { color: false, unicode: true };

test("every card line has the same width, whatever the content", () => {
  const nasty = receipt({
    checks: [
      check(),
      check({ id: "x".repeat(64), required: false, status: "FAIL", reason: "exit code 1 ".repeat(9) }),
      check({
        id: "名前名前名前名前名前名前名前名前",
        status: "TIMEOUT",
        reason: "テスト".repeat(30),
        durationMs: 3_599_000,
      }),
      check({ id: "s", status: "SKIPPED", startedAt: null, durationMs: 0 }),
    ],
    findings: [
      {
        ruleId: "tests.skipped",
        severity: "warning",
        message: "word ".repeat(80),
        path: `${"dir/".repeat(60)}日本.js`,
      },
      { ruleId: "policy.sensitive-path", severity: "fail", message: "y".repeat(300), path: "k.pem" },
    ],
  });
  const stale: Freshness = {
    state: "STALE",
    receipt: nasty,
    changedSince: Array.from({ length: 9 }, (_, i) => `${"long/".repeat(30)}${i}`),
    headMoved: true,
    detail: "9 files changed since the checks ran.",
  };
  for (const unicode of [true, false]) {
    const lines = renderCard(nasty, { color: false, unicode }, stale).trimEnd().split("\n");
    const card = lines.filter((l) => !l.startsWith("  "));
    assert.deepEqual([...new Set(card.map(textWidth))], [72], card.join("\n"));
    if (!unicode) assert.doesNotMatch(card.join("").replaceAll(/[名前テスト日本]/g, ""), /[^\x20-\x7e]/);
  }
});

test("colour carries no information of its own", () => {
  const colored = renderCard(receipt(), { color: true, unicode: true });
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing colour codes
  assert.equal(colored.replace(/\x1b\[[\d;]*m/g, ""), renderCard(receipt(), PLAIN));
  assert.match(renderCard(receipt(), PLAIN), /PASS {2}1 of 1 required checks passed\./);
  assert.match(renderCard(receipt(), PLAIN), /41 tests, 1 skipped/);
  assert.match(renderCard(receipt(), PLAIN), /1\/1 checks/);
});

test("desktop card never shows a stale PASS and surfaces unpushed commits", () => {
  const stale: Freshness = {
    state: "STALE",
    receipt: receipt(),
    changedSince: ["src/cart.js"],
    headMoved: false,
    detail: "1 file changed since the checks ran.",
  };
  const out = renderCard(receipt(), PLAIN, stale);
  assert.match(out, /S T A L E/);
  assert.doesNotMatch(out, /P A S S/);
  assert.match(out, /src\/cart\.js/);
  assert.match(renderCard(receipt(), PLAIN, undefined, 2), /2 commit\(s\) not pushed/);
});

test("text from the change cannot drive the terminal or the page", () => {
  const evil = '\x1b[2J\u202e<script>alert(1)</script>"\u0007.js';
  const r = receipt({
    checks: [
      check({ status: "FAIL", reason: evil, stdout: { excerpt: evil, bytes: 1, truncated: false, sha256: "" } }),
    ],
    findings: [{ ruleId: "policy.sensitive-path", severity: "warning", message: evil, path: evil }],
  });
  const unsafe = ["\x1b", "\x07", "\u202e"];
  const card = renderCard(r, PLAIN);
  assert.ok(unsafe.every((c) => !card.includes(c)));
  const html = renderHtml(r);
  assert.ok([...unsafe, "<script"].every((c) => !html.includes(c)));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /default-src 'none'/);
});

test("the pull request summary says how to reproduce it", () => {
  const text = renderPr(receipt());
  assert.match(text, /^### checkdocket: PASS\n/);
  assert.match(text, /41 tests, 1 skipped/);
  assert.match(text, /checkdocket verify --base origin\/main --execute/);
  assert.match(text, /plus changes that were not committed/);
});

test("the fingerprint is stable, 17x9, and differs between diffs", () => {
  const a = fingerprintArt("0123456789abcdef".repeat(4));
  assert.deepEqual(a, fingerprintArt("0123456789abcdef".repeat(4)));
  assert.equal(a.length, 9);
  assert.ok(a.every((l) => l.length === 17));
  assert.notDeepEqual(a, fingerprintArt("1123456789abcdef".repeat(4)));
});

test("terminal detection and text fitting", () => {
  assert.equal(detectStyle(true, {}).color, true);
  assert.equal(detectStyle(false, {}).color, false);
  assert.equal(detectStyle(true, { NO_COLOR: "1", FORCE_COLOR: "1" }).color, false);
  assert.equal(detectStyle(false, { FORCE_COLOR: "1" }).color, true);
  assert.equal(detectStyle(true, { TERM: "dumb" }).color, false);
  assert.equal(detectStyle(true, { LANG: "C" }).unicode, false);
  assert.equal(detectStyle(true, { LANG: "en_US.UTF-8" }).unicode, true);
  assert.equal(fit("src/very/long/path.ts", 10, "end"), "…g/path.ts".slice(-10));
  assert.equal(textWidth(fit("日本語日本語", 5)), 5);
  assert.equal(safeText("a\nb\x1b[31m"), "a b[31m");
});
