import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cli, commit, configWith, git, latest, makeRepo, ROOT, tempDir, write } from "./helpers.js";

const NODE_ZERO = "ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0";
const say = (text: string) => `console.log(${JSON.stringify(text)})`;
const ok = { id: "ok", js: "console.log('fine')" };
const hook = (cwd: string, input: unknown, ...args: string[]) => {
  const run = spawnSync(process.execPath, [join(ROOT, "dist/src/cli/main.js"), "hook", "stop", ...args], {
    cwd,
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as { decision?: string; reason?: string; systemMessage?: string };
};

test("a check that exits 0 without running a test is not a PASS", () => {
  const repo = makeRepo(configWith([{ id: "t", js: say(NODE_ZERO) }]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 3, run.stdout);
  const receipt = latest(repo);
  assert.equal(receipt.checks[0]?.status, "PASS", "the exit code itself is reported truthfully");
  assert.deepEqual(receipt.checks[0]?.tests, { runner: "node:test", passed: 0, failed: 0, skipped: 0 });
  assert.equal(receipt.findings[0]?.ruleId, "check.no-tests-ran");
});

test("a real `node --test` whose glob matches nothing is caught", () => {
  const repo = makeRepo(configWith([{ id: "t", args: ["--test", "nomatch/*.js"] }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 3);
});

test("allowNoTests accepts it, and an optional check only warns", () => {
  const allowed = makeRepo(configWith([{ id: "t", js: say(NODE_ZERO), allowNoTests: true }]));
  assert.equal(cli(allowed, ["verify", "--execute"]).code, 0);
  const optional = makeRepo(configWith([ok, { id: "t", js: say(NODE_ZERO), required: false }]));
  assert.equal(cli(optional, ["verify", "--execute"]).code, 0);
  assert.equal(latest(optional).findings[0]?.severity, "warning");
});

test("failures reported in the output of a command that exits 0 are not a PASS", () => {
  const repo = makeRepo(configWith([{ id: "t", js: say("==== 2 failed, 3 passed in 0.10s ====") }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 3);
  assert.equal(latest(repo).findings[0]?.ruleId, "check.hidden-failures");
});

test("weakened tests: a warning by default, FAIL when the policy says so, off when off", () => {
  const body = "test('a', () => { assert.ok(f()); });\n";
  for (const [mode, code] of [
    ["warn", 0],
    ["fail", 1],
    ["off", 0],
  ] as const) {
    const repo = makeRepo(configWith([ok], { changePolicy: { onTestWeakening: mode } }));
    write(repo, "a.test.js", body);
    commit(repo);
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
    write(repo, "a.test.js", body.replace("test(", "test.skip("));
    assert.equal(cli(repo, ["verify", "--execute"]).code, code, mode);
    assert.equal(
      latest(repo).findings.some((f) => f.ruleId === "tests.skipped" && f.path === "a.test.js"),
      mode !== "off",
    );
  }
});

test("status: none, fresh, still fresh after a commit, stale after an edit, fresh when undone", () => {
  const repo = makeRepo(configWith([ok]));
  assert.equal(cli(repo, ["status"]).code, 3);
  write(repo, "a.js", "1");
  assert.equal(cli(repo, ["verify", "--execute"]).code, 0);
  const fresh = cli(repo, ["status"]);
  assert.equal(fresh.code, 0, fresh.stdout + fresh.stderr);
  assert.match(fresh.stdout, /^FRESH PASS/);

  commit(repo);
  const committed = cli(repo, ["status"]);
  assert.equal(committed.code, 0, committed.stdout);
  assert.match(committed.stdout, /HEAD moved, but the files are identical/);

  write(repo, "a.js", "2");
  write(repo, "new.js", "2");
  const stale = cli(repo, ["status", "--format", "json"]);
  assert.equal(stale.code, 3);
  const data = JSON.parse(stale.stdout) as { state: string; changedSince: string[] };
  assert.equal(data.state, "STALE");
  assert.deepEqual(data.changedSince, ["a.js", "new.js"]);

  write(repo, "a.js", "1");
  rmSync(join(repo, "new.js"));
  assert.equal(cli(repo, ["status"]).code, 0);
});

test("status: an unchanged tree keeps the exit code of a bad verdict; an edited receipt is refused", () => {
  const repo = makeRepo(configWith([{ id: "bad", js: "process.exit(1)" }]));
  cli(repo, ["verify", "--execute"]);
  assert.equal(cli(repo, ["status"]).code, 1);
  const path = join(repo, ".checkdocket/runs/latest.json");
  const receipt = latest(repo);
  receipt.run.verdict = "PASS";
  (receipt.checks[0] as { status: string }).status = "PASS";
  writeFileSync(path, JSON.stringify(receipt));
  const run = cli(repo, ["status"]);
  assert.equal(run.code, 5);
  assert.match(run.stdout, /ALTERED/);
});

test("content hashes stay in the local state file, not in the receipt", () => {
  const repo = makeRepo(configWith([ok]));
  write(repo, "a.js", "1");
  cli(repo, ["verify"]);
  const state = JSON.parse(readFileSync(join(repo, ".checkdocket/runs/latest.state.json"), "utf8")) as {
    contents: Record<string, string>;
  };
  const hash = state.contents["a.js"]?.split(":")[1] as string;
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(latest(repo)).includes(hash));
});

test("init detects the project and the config it writes is valid", () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ "package.json": '{"scripts":{"test":"node --test","lint":"x"}}' }, /args: \["run", "test"\][\s\S]*id: lint/],
    [
      { "package.json": '{"scripts":{"test":"vitest"}}', "pnpm-lock.yaml": "" },
      /executable: "pnpm"[\s\S]*passEnv: \["HOME"\]/,
    ],
    [{ "pyproject.toml": "[tool.pytest.ini_options]" }, /args: \["-m", "pytest"\]/],
    [{ "tests/test_a.py": "" }, /"unittest", "discover"/],
    [{ "go.mod": "module x" }, /executable: "go"/],
    [{ "Cargo.toml": "" }, /executable: "cargo"/],
    [{ Makefile: "test:\n\ttrue\n" }, /executable: "make"/],
    [
      { "package.json": '{"scripts":{"test":"x"}}', "go.mod": "module x" },
      /id: unit-tests\n[\s\S]*id: unit-tests-go\n/,
    ],
    [
      { "package.json": '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' },
      /Nothing was detected/,
    ],
  ];
  for (const [files, expected] of cases) {
    const repo = makeRepo();
    for (const [path, content] of Object.entries(files)) write(repo, path, content);
    const run = cli(repo, ["init"]);
    assert.equal(run.code, 0, run.stderr);
    assert.match(readFileSync(join(repo, ".checkdocket.yml"), "utf8"), expected);
    assert.equal(cli(repo, ["config", "validate"]).code, 0);
  }
});

test("init, verify, status work in a repository without a remote", () => {
  const repo = makeRepo();
  git(repo, "update-ref", "-d", "refs/remotes/origin/main");
  write(repo, "package.json", '{"scripts":{"test":"node --test"}}');
  write(repo, "a.test.js", "require('node:test').test('a', () => {});");
  assert.match(cli(repo, ["init"]).stdout, /compared with: HEAD/);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.equal(latest(repo).checks[0]?.tests?.passed, 1);
  assert.equal(cli(repo, ["status"]).code, 0);
});

test("init --agent adds the hook once and keeps existing settings", () => {
  const repo = makeRepo(configWith([ok]));
  write(
    repo,
    ".claude/settings.json",
    '{"model":"x","hooks":{"Stop":[{"hooks":[{"type":"command","command":"say hi"}]}]}}',
  );
  for (let i = 0; i < 2; i++) assert.equal(cli(repo, ["init", "--agent", "claude"]).code, 0);
  const settings = JSON.parse(readFileSync(join(repo, ".claude/settings.json"), "utf8"));
  assert.equal(settings.model, "x");
  assert.deepEqual(
    settings.hooks.Stop.map((s: { hooks: { command: string }[] }) => s.hooks[0]?.command),
    ["say hi", "checkdocket hook stop"],
  );
  assert.equal(cli(repo, ["init", "--agent", "codex"]).code, 0);
  assert.ok(existsSync(join(repo, ".codex/hooks.json")));
  assert.equal(cli(repo, ["init", "--agent", "nope"]).code, 2);

  write(repo, ".claude/settings.json", "{ // comment\n}");
  assert.equal(cli(repo, ["init", "--agent", "claude"]).code, 2);
  assert.equal(readFileSync(join(repo, ".claude/settings.json"), "utf8"), "{ // comment\n}", "left untouched");
});

test("init --agent refuses a settings directory that leaves the repository", () => {
  const repo = makeRepo(configWith([ok]));
  const outside = tempDir();
  symlinkSync(outside, join(repo, ".claude"));
  assert.equal(cli(repo, ["init", "--agent", "claude"]).code, 2);
  assert.ok(!existsSync(join(outside, "settings.json")));
});

test("stop hook: sends an unsupported claim back once, lets a supported one through", () => {
  const repo = makeRepo(configWith([ok]));
  const claim = { cwd: repo, stop_hook_active: false, last_assistant_message: "Done. All tests pass." };
  assert.deepEqual(hook(repo, claim), {}, "nothing changed yet");
  write(repo, "a.js", "1");
  const blocked = hook(repo, claim);
  assert.equal(blocked.decision, "block");
  assert.match(blocked.reason ?? "", /no checkdocket receipt/);
  assert.deepEqual(hook(repo, { ...claim, stop_hook_active: true }), {}, "never twice in a row");
  assert.deepEqual(hook(repo, { ...claim, last_assistant_message: "Which port should I use?" }), {});
  assert.equal(hook(repo, { ...claim, last_assistant_message: "Which port?" }, "--always").decision, "block");
  assert.deepEqual(hook(repo, { ...claim, background_tasks: [{ id: "1" }] }), {});

  cli(repo, ["verify", "--execute"]);
  assert.match(hook(repo, claim).systemMessage ?? "", /PASS for the current code/);
  assert.deepEqual(hook(repo, { ...claim, turn_id: "t" }), {}, "Codex shows systemMessage as a warning");
  write(repo, "a.js", "2");
  assert.match(hook(repo, claim).reason ?? "", /stale: "a\.js" changed after the checks ran/);
});

test("stop hook: without --execute it runs no project command; with it, it reports the failure", () => {
  const marker = join(tempDir(), "ran");
  const repo = makeRepo(
    configWith([{ id: "t", js: `require('fs').writeFileSync(${JSON.stringify(marker)},'');process.exit(3)` }]),
  );
  write(repo, "a.js", "1");
  assert.equal(hook(repo, { last_assistant_message: "fixed" }).decision, "block");
  assert.ok(!existsSync(marker));
  const run = hook(repo, { last_assistant_message: "fixed" }, "--execute");
  assert.match(run.reason ?? "", /is FAIL \(t: exit code 3\)/);
  assert.ok(existsSync(marker));
});

test("stop hook: its own problems never trap a session", () => {
  assert.deepEqual(hook(tempDir(), { last_assistant_message: "done" }), {}, "not a repository");
  assert.deepEqual(hook(makeRepo(), "not json"), {});
  const broken = makeRepo("nonsense: [");
  write(broken, "a.js", "1");
  assert.deepEqual(hook(broken, { last_assistant_message: "done" }), {});
});

test("formats: piped output stays plain, others on request, unknown ones are refused", () => {
  const repo = makeRepo(configWith([ok]));
  const plain = cli(repo, ["verify", "--execute"]);
  assert.match(plain.stdout, /^PASS {5}ok\nVerdict: PASS\nReceipt: /);
  assert.equal(JSON.parse(cli(repo, ["verify", "--execute", "--format", "json"]).stdout).run.verdict, "PASS");
  assert.match(cli(repo, ["verify", "--execute", "--format", "card"]).stdout, /checkdocket_/);
  assert.match(cli(repo, ["report", "--format", "card"]).stdout, /Same picture, same change/);
  assert.match(cli(repo, ["report", "--format", "pr"]).stdout, /^### checkdocket: PASS/);
  assert.match(cli(repo, ["report", "--format", "html"]).stdout, /^<!doctype html>/);
  assert.equal(cli(repo, ["report", "--format", "xml"]).code, 2);
  assert.match(cli(repo, ["verfy"]).stderr, /Commands: init/);
});

test("a virtualenv inside the repository works through the generated config", () => {
  const repo = makeRepo();
  mkdirSync(join(repo, ".venv/bin"), { recursive: true });
  writeFileSync(join(repo, ".venv/bin/python"), '#!/bin/sh\necho "2 passed in 0.01s"\n');
  chmodSync(join(repo, ".venv/bin/python"), 0o755);
  write(repo, "requirements.txt", "pytest\n");
  write(repo, ".gitignore", ".venv\n");
  assert.equal(cli(repo, ["init"]).code, 0);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.equal(latest(repo).checks[0]?.tests?.passed, 2);
});
