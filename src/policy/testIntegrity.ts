import type { ChangedFile, Finding } from "../receipts/types.js";

/**
 * Looks for the quickest ways to a green run that do not fix anything: tests
 * deleted, skipped, focused with `.only`, stripped of assertions, or a check
 * command that can no longer fail.
 *
 * This is counting with regular expressions, not parsing. It compares totals
 * over the whole change, so moving a test between files is not reported, and
 * it prefers missing a clever case to accusing an honest one. Findings are
 * warnings unless the config says otherwise.
 */

export interface FilePair {
  path: string;
  status: ChangedFile["status"];
  before: string | null;
  after: string | null;
}

interface Language {
  ext: RegExp;
  comment: RegExp;
  test: RegExp;
  skip: RegExp;
  only?: RegExp;
  assertion: RegExp;
}

const C_COMMENT = /^\s*(?:\/\/|\/\*|\*)/;
const HASH_COMMENT = /^\s*#/;

const LANGUAGES: Language[] = [
  {
    ext: /\.[cm]?[jt]sx?$/,
    comment: C_COMMENT,
    test: /(?<![\w.$])(?:it|test|specify)(?:\.(?:each|concurrent|sequential|only|skip|todo|failing|fails))*\s*[(`]/g,
    skip: /(?<![\w.$])(?:(?:it|test|describe|suite|context)(?:\.concurrent)?\.(?:skip|todo|fixme)\b|x(?:it|test|describe)\s*\()|\bt\.skip\s*\(|\bskip:\s*(?:true\b|["'`])/g,
    only: /(?<![\w.$])(?:it|test|describe|suite|context)(?:\.concurrent)?\.only\b/g,
    assertion: /\b(?:expect|assert(?:\.\w+)*)\s*\(/g,
  },
  {
    ext: /\.py$/,
    comment: HASH_COMMENT,
    test: /^\s*(?:async\s+)?def\s+test\w*/g,
    skip: /@(?:pytest\.mark\.(?:skip|skipif|xfail)|unittest\.(?:skip\w*|expectedFailure))\b|\bpytest\.skip\s*\(|\bself\.skipTest\s*\(/g,
    assertion: /^\s*assert\b|\bself\.(?:assert\w+|fail)\s*\(|\bpytest\.raises\s*\(/g,
  },
  {
    ext: /\.go$/,
    comment: C_COMMENT,
    test: /^func\s+Test\w*\s*\(/g,
    skip: /\b[tb]\.Skip(?:f|Now)?\s*\(/g,
    assertion: /\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:assert|require)\.\w+\s*\(/g,
  },
  {
    ext: /\.rs$/,
    comment: C_COMMENT,
    test: /#\[(?:\w+::)*test\b/g,
    skip: /#\[ignore\b/g,
    assertion: /\bassert(?:_eq|_ne|_matches)?!/g,
  },
  {
    ext: /\.(?:java|kt|cs)$/,
    comment: C_COMMENT,
    test: /@(?:Test|ParameterizedTest)\b|\[(?:Fact|Theory|Test|TestCase|TestMethod)\b/g,
    skip: /@(?:Disabled|Ignore)\b|\[Ignore\b|\bSkip\s*=\s*"/g,
    assertion: /\b[Aa]ssert\w*\s*[.(]|\.Should\(/g,
  },
  {
    ext: /\.rb$/,
    comment: HASH_COMMENT,
    test: /^\s*(?:it|test|specify)\b|^\s*def\s+test_\w+/g,
    skip: /^\s*(?:xit|xdescribe|xcontext|skip|pending)\b/g,
    assertion: /\b(?:expect|assert\w*|refute\w*)\b\s*[({ ]/g,
  },
];

const TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|specs?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|_(?:test|spec)\.(?:go|py|rb|rs)$|(?:^|\/)test_[^/]*\.py$|Tests?\.(?:java|kt|cs)$/;

/** Files that decide whether a check can fail at all. */
const RUNNER_PATH =
  /(?:^|\/)(?:package\.json|Makefile|makefile|justfile|Justfile|tox\.ini|noxfile\.py|Jenkinsfile|\.gitlab-ci\.yml)$|^\.github\/workflows\/[^/]+\.ya?ml$|(?:^|\/)(?:jest|vitest)\.config\.[cm]?[jt]s$/;

const BYPASS =
  /\|\|\s*(?:true\b|:(?=\s|"|'|$)|exit 0\b)|--passWithNoTests\b|\bpassWithNoTests["']?\s*:\s*true|\bcontinue-on-error:\s*true\b|-DskipTests\b|-Dmaven\.test\.skip\b/g;

/** Rust keeps unit tests next to the code, so every .rs file can hold tests. */
export const isTestFile = (path: string) =>
  LANGUAGES.some((l) => l.ext.test(path)) && (TEST_PATH.test(path) || path.endsWith(".rs"));
export const isRunnerFile = (path: string) => RUNNER_PATH.test(path);

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

interface Tally {
  tests: number;
  skips: number;
  focused: number;
  assertions: number;
}

export function tally(path: string, text: string | null): Tally {
  const total: Tally = { tests: 0, skips: 0, focused: 0, assertions: 0 };
  const lang = LANGUAGES.find((l) => l.ext.test(path));
  if (!lang || text === null) return total;
  for (const line of text.split("\n")) {
    // A commented-out test is a removed test.
    if (lang.comment.test(line) && !/^\s*#\[/.test(line)) continue;
    total.tests += count(line, lang.test);
    total.skips += count(line, lang.skip);
    if (lang.only) total.focused += count(line, lang.only);
    total.assertions += count(line, lang.assertion);
  }
  return total;
}

const significant = (text: string) =>
  new Set(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 12),
  );

/** True when most of a deleted file's lines live on in another changed test file. */
function movedElsewhere(gone: string, others: readonly FilePair[]): boolean {
  const lines = significant(gone);
  if (lines.size === 0) return true;
  return others.some((o) => {
    if (o.after === null) return false;
    const there = significant(o.after);
    let shared = 0;
    for (const line of lines) if (there.has(line)) shared++;
    return shared >= lines.size / 2;
  });
}

const MAX_PER_RULE = 10;
const n = (value: number, noun: string) => `${value} ${noun}${value === 1 ? "" : "s"}`;

export function evaluateTestIntegrity(files: readonly FilePair[], severity: "warning" | "fail"): Finding[] {
  const findings: Finding[] = [];
  const add = (ruleId: string, path: string, message: string) => {
    if (findings.filter((f) => f.ruleId === ruleId).length < MAX_PER_RULE)
      findings.push({ ruleId, severity, message, path });
  };

  const tests = files.filter((f) => isTestFile(f.path));
  const rows = tests.map((f) => ({ file: f, a: tally(f.path, f.before), b: tally(f.path, f.after) }));
  const net = (key: keyof Tally) => rows.reduce((sum, r) => sum + r.b[key] - r.a[key], 0);

  const deleted = new Set<string>();
  for (const { file, a } of rows) {
    if (file.after !== null || file.before === null || a.tests === 0) continue;
    if (movedElsewhere(file.before, tests)) continue;
    deleted.add(file.path);
    add("tests.file-deleted", file.path, `A test file with ${n(a.tests, "test")} was deleted.`);
  }
  if (net("skips") > 0) {
    for (const { file, a, b } of rows) {
      const more = b.skips - a.skips;
      if (more > 0) add("tests.skipped", file.path, `${n(more, "skip marker")} added; a skipped test proves nothing.`);
    }
  }
  if (net("focused") > 0) {
    for (const { file, a, b } of rows) {
      const more = b.focused - a.focused;
      if (more > 0) add("tests.focused", file.path, `${n(more, '".only" marker')} added; other tests may not run.`);
    }
  }
  const fewerTests = net("tests") < 0;
  const fewerAssertions = net("assertions") < 0;
  for (const { file, a, b } of rows) {
    if (deleted.has(file.path) || file.after === null) continue;
    const lostTests = a.tests - b.tests;
    const lostAssertions = a.assertions - b.assertions;
    if (fewerTests && lostTests > 0) add("tests.removed", file.path, `${n(lostTests, "test")} removed from this file.`);
    else if (fewerAssertions && lostAssertions > 0 && isTestPath(file.path))
      add("tests.assertions-removed", file.path, `${n(lostAssertions, "assertion")} removed from this file.`);
  }

  for (const file of files) {
    if (!isRunnerFile(file.path) || file.after === null) continue;
    const more = count(file.after, BYPASS) - count(file.before ?? "", BYPASS);
    if (more > 0)
      add(
        "tests.bypass-added",
        file.path,
        'Something that hides failures was added: an "or true" fallback, passWithNoTests, continue-on-error or skipTests.',
      );
  }
  return findings;
}

/** Assertions in ordinary Rust code are not test assertions. */
const isTestPath = (path: string) => TEST_PATH.test(path);
