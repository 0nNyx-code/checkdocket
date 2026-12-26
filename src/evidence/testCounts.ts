import type { StreamEvidence, TestCounts } from "../receipts/types.js";

/**
 * Reads the summary lines test runners print, to answer one question an exit
 * code cannot: did any test actually run?
 *
 * Every pattern here was written against real runner output (see
 * docs/real-world-problems.md for the table). The rule is to miss rather than
 * to guess: output we do not recognise yields `null`, never zero.
 */

type Tally = { runner: string; passed: number; failed: number; skipped: number };

const num = (text: string, re: RegExp) => Number(re.exec(text)?.[1] ?? 0);

/** node --test, spec reporter ("ℹ pass 3") and TAP ("# pass 3"). */
function nodeTest(lines: string[]): Tally[] {
  const out: Tally[] = [];
  let current: Record<string, number> | null = null;
  for (const line of lines) {
    const m = /^(?:ℹ|#) (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line);
    if (!m) continue;
    if (m[1] === "tests") current = {};
    if (!current) continue;
    current[m[1] as string] = Number(m[2]);
    if (m[1] === "todo") {
      const { pass = 0, fail = 0, cancelled = 0, skipped = 0, todo = 0 } = current;
      out.push({ runner: "node:test", passed: pass, failed: fail + cancelled, skipped: skipped + todo });
      current = null;
    }
  }
  return out;
}

/** Runners whose summary fits on one line. */
function oneLiners(line: string): Tally | null {
  // Jest: "Tests:       1 failed, 1 skipped, 2 passed, 4 total"
  if (/^Tests: +.*\b\d+ total$/.test(line)) {
    return {
      runner: "jest",
      passed: num(line, /(\d+) passed/),
      failed: num(line, /(\d+) failed/),
      skipped: num(line, /(\d+) skipped/) + num(line, /(\d+) todo/),
    };
  }
  if (/^No tests found, exiting with code 0$/.test(line)) return { runner: "jest", passed: 0, failed: 0, skipped: 0 };
  // Vitest: "      Tests  1 failed | 2 passed | 1 skipped (4)"
  if (/^\s*Tests {2}(?:\d+ (?:passed|failed|skipped|todo|expected fail)(?: \| )?)+ \(\d+\)$/.test(line)) {
    return {
      runner: "vitest",
      passed: num(line, /(\d+) passed/) + num(line, /(\d+) expected fail/),
      failed: num(line, /(\d+) failed/),
      skipped: num(line, /(\d+) skipped/) + num(line, /(\d+) todo/),
    };
  }
  if (/^No test files found, exiting with code 0$/.test(line)) {
    return { runner: "vitest", passed: 0, failed: 0, skipped: 0 };
  }
  // Mocha: "  12 passing (34ms)", then optional "  1 pending" / "  2 failing"
  let m = /^ {2}(\d+) (passing|pending|failing)(?: \([^)]*\))?$/.exec(line);
  if (m) {
    const n = Number(m[1]);
    return {
      runner: "mocha",
      passed: m[2] === "passing" ? n : 0,
      failed: m[2] === "failing" ? n : 0,
      skipped: m[2] === "pending" ? n : 0,
    };
  }
  // pytest: "=== 1 passed, 1 skipped in 0.02s ===", or the bare -q form
  m =
    /^(?:=+ )?((?:\d+ (?:passed|failed|skipped|deselected|xfailed|xpassed|errors?|warnings?|rerun)(?:, )?)+|no tests ran) in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/.exec(
      line,
    );
  if (m) {
    const s = m[1] as string;
    return {
      runner: "pytest",
      passed: num(s, /(\d+) passed/) + num(s, /(\d+) xpassed/) + num(s, /(\d+) xfailed/),
      failed: num(s, /(\d+) failed/) + num(s, /(\d+) error/),
      skipped: num(s, /(\d+) skipped/) + num(s, /(\d+) deselected/),
    };
  }
  // cargo test: "test result: ok. 3 passed; 0 failed; 1 ignored; ..."
  m = /^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored; \d+ measured; (\d+) filtered out/.exec(line);
  if (m) {
    return { runner: "cargo", passed: Number(m[1]), failed: Number(m[2]), skipped: Number(m[3]) + Number(m[4]) };
  }
  return null;
}

/** unittest: "Ran 4 tests in 0.01s", then "OK (skipped=1)" or "FAILED (failures=1, errors=1)". */
function unittest(lines: string[]): Tally[] {
  const out: Tally[] = [];
  lines.forEach((line, i) => {
    const m = /^Ran (\d+) tests? in [\d.]+s$/.exec(line);
    if (!m) return;
    const tail = lines.slice(i + 1, i + 4).find((l) => /^(?:OK|FAILED|NO TESTS RAN)\b/.test(l)) ?? "";
    const failed = num(tail, /failures=(\d+)/) + num(tail, /errors=(\d+)/);
    const skipped = num(tail, /skipped=(\d+)/);
    out.push({ runner: "unittest", passed: Math.max(0, Number(m[1]) - failed - skipped), failed, skipped });
  });
  return out;
}

/**
 * Without -v, `go test` does not say how many tests ran, only that a package
 * had none. So Go contributes a zero when *every* package had none, and
 * otherwise makes the total unknown.
 */
function go(lines: string[]): "none" | "unknown" | null {
  let empty = 0;
  for (const line of lines) {
    if (/^\?\s+\S+\s+\[no test files\]$/.test(line) || /^ok\s+\S+\s.*\[no tests to run\]$/.test(line)) empty++;
    else if (/^(?:ok|FAIL)\s+\S+\s+(?:[\d.]+s|\(cached\))/.test(line)) return "unknown";
  }
  return empty > 0 ? "none" : null;
}

export function countTests(...streams: (StreamEvidence | null)[]): TestCounts | null {
  // A cut stream may have lost a summary, so its totals would be wrong.
  if (streams.some((s) => s?.truncated)) return null;
  const tallies: Tally[] = [];
  for (const stream of streams) {
    if (!stream) continue;
    const lines = stream.excerpt.split("\n").map((l) => l.trimEnd());
    const goState = go(lines);
    if (goState === "unknown") return null;
    if (goState === "none") tallies.push({ runner: "go", passed: 0, failed: 0, skipped: 0 });
    tallies.push(...nodeTest(lines), ...unittest(lines));
    for (const line of lines) {
      const t = oneLiners(line);
      if (t) tallies.push(t);
    }
  }
  if (tallies.length === 0) return null;
  const sum = (key: "passed" | "failed" | "skipped") => tallies.reduce((n, t) => n + t[key], 0);
  return {
    runner: [...new Set(tallies.map((t) => t.runner))].join("+"),
    passed: sum("passed"),
    failed: sum("failed"),
    skipped: sum("skipped"),
  };
}
