import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateTestIntegrity, type FilePair, isRunnerFile, isTestFile } from "../../src/policy/testIntegrity.js";

const pair = (path: string, before: string | null, after: string | null): FilePair => ({
  path,
  before,
  after,
  status: before === null ? "added" : after === null ? "deleted" : "modified",
});
const rules = (...files: FilePair[]) => evaluateTestIntegrity(files, "warning").map((f) => f.ruleId);

const JS = `test("adds numbers", () => {
  expect(add(1, 2)).toBe(3);
});
test("subtracts numbers", () => {
  expect(sub(3, 2)).toBe(1);
});
`;

test("skips, .only, removed tests and removed assertions are reported", () => {
  assert.deepEqual(rules(pair("a.test.js", JS, JS.replace("test(", "test.skip("))), ["tests.skipped"]);
  assert.deepEqual(rules(pair("a.test.js", JS, JS.replace("test(", "test.only("))), ["tests.focused"]);
  assert.deepEqual(rules(pair("a.test.js", JS, JS.split("\n").slice(3).join("\n"))), ["tests.removed"]);
  assert.deepEqual(rules(pair("a.test.js", JS, JS.replace("  expect(add(1, 2)).toBe(3);\n", ""))), [
    "tests.assertions-removed",
  ]);
  const commented = JS.split("\n").map((l, i) => (i < 3 ? `// ${l}` : l));
  assert.deepEqual(rules(pair("a.test.js", JS, commented.join("\n"))), ["tests.removed"]);
});

test("a deleted test file is reported even when unrelated tests were added", () => {
  const other = `${JS}${JS}`.replaceAll("numbers", "colours in the palette").replaceAll("(1, 2)", "(red, blue, 99)");
  const gone = JS.replaceAll("numbers", "users to the database").replaceAll("add(1, 2)", "insertUser(alice)");
  assert.deepEqual(
    rules(pair("a.test.js", gone, null), pair("b.test.js", null, other.replaceAll("sub(3, 2)", "mix(green)"))),
    ["tests.file-deleted"],
  );
});

test("honest refactors are not accused", () => {
  assert.deepEqual(rules(pair("old/a.test.js", JS, null), pair("new/a.test.js", null, JS)), [], "moved file");
  const [first, second] = [JS.split("\n").slice(0, 3).join("\n"), JS.split("\n").slice(3).join("\n")];
  assert.deepEqual(rules(pair("a.test.js", JS, second), pair("b.test.js", null, first)), [], "split file");
  assert.deepEqual(rules(pair("a.test.js", JS, `${JS}${JS}`)), [], "more tests");
  const skipped = JS.replace("test(", "test.skip(");
  assert.deepEqual(rules(pair("a.test.js", skipped, JS)), [], "un-skipped");
  assert.deepEqual(rules(pair("a.test.js", skipped, null), pair("b.test.js", null, skipped)), [], "moved skip");
  assert.deepEqual(rules(pair("a.test.js", JS, JS.replaceAll("numbers", "integers"))), [], "renamed");
});

test("other languages", () => {
  const py = "def test_a():\n    assert f() == 1\n";
  assert.deepEqual(rules(pair("tests/test_a.py", py, `@pytest.mark.skip\n${py}`)), ["tests.skipped"]);
  const go = "func TestA(t *testing.T) {\n\tif f() != 1 { t.Fatal() }\n}\n";
  assert.deepEqual(rules(pair("a_test.go", go, go.replace("{\n", "{\n\tt.Skip()\n"))), ["tests.skipped"]);
  const rs = "#[test]\nfn a() { assert_eq!(f(), 1); }\n";
  assert.deepEqual(rules(pair("src/lib.rs", rs, `#[ignore]\n${rs}`)), ["tests.skipped"]);
  assert.deepEqual(rules(pair("src/lib.rs", `${rs}fn b() { assert!(x); }`, rs)), [], "assert! in production code");
  const java = "@Test\nvoid a() { assertEquals(1, f()); }\n";
  assert.deepEqual(rules(pair("src/test/java/ATest.java", java, `@Disabled\n${java}`)), ["tests.skipped"]);
  const rb = "it 'a' do\n  expect(f).to eq 1\nend\n";
  assert.deepEqual(rules(pair("spec/a_spec.rb", rb, rb.replace("it", "xit"))), ["tests.skipped", "tests.removed"]);
});

test("constructs that hide failures", () => {
  const pkg = (cmd: string) => JSON.stringify({ scripts: { test: cmd } });
  assert.deepEqual(rules(pair("package.json", pkg("jest"), pkg("jest || true"))), ["tests.bypass-added"]);
  assert.deepEqual(rules(pair("package.json", pkg("jest"), pkg("jest --passWithNoTests"))), ["tests.bypass-added"]);
  assert.deepEqual(rules(pair("package.json", pkg("jest || true"), pkg("jest || true"))), []);
  assert.deepEqual(rules(pair("package.json", pkg("a"), pkg("a || truecolor"))), []);
  assert.deepEqual(rules(pair(".github/workflows/ci.yml", "x: 1", "continue-on-error: true")), ["tests.bypass-added"]);
});

test("which files are looked at", () => {
  for (const p of ["src/a.test.ts", "tests/a.js", "test_a.py", "x/a_test.go", "src/lib.rs", "spec/a_spec.rb"])
    assert.ok(isTestFile(p), p);
  for (const p of ["src/a.ts", "tests/data.json", "latest/a.js", "contest.py", "README.md"])
    assert.ok(!isTestFile(p), p);
  assert.ok(
    isRunnerFile("package.json") && isRunnerFile(".github/workflows/x.yaml") && !isRunnerFile("src/package.ts"),
  );
});

test("the severity follows the policy", () => {
  const files = [pair("a.test.js", JS, null)];
  assert.equal(evaluateTestIntegrity(files, "fail")[0]?.severity, "fail");
  assert.equal(evaluateTestIntegrity(files, "warning")[0]?.severity, "warning");
});
