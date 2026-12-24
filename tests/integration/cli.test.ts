import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cli, commit, configWith, git, latest, makeRepo, ROOT, tempDir, write } from "./helpers.js";

const ok = { id: "ok", js: "console.log('fine')" };

test("init creates a valid config and never overwrites without --force", () => {
  const repo = makeRepo();
  assert.equal(cli(repo, ["init"]).code, 0);
  assert.equal(cli(repo, ["config", "validate"]).code, 0);
  write(repo, ".checkdocket.yml", "mine");
  const again = cli(repo, ["init"]);
  assert.equal(again.code, 2);
  assert.match(again.stderr, /--force/);
  assert.equal(readFileSync(join(repo, ".checkdocket.yml"), "utf8"), "mine");
  assert.equal(cli(repo, ["init", "--force"]).code, 0);
  assert.equal(cli(repo, ["config", "validate"]).code, 0);
});

test("init outside a Git repository is refused", () => {
  const run = cli(tempDir(), ["init"]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /Not inside a Git/);
});

test("invalid config: useful error, exit 2, nothing executed", () => {
  const repo = makeRepo(configWith([{ ...ok, shell: true }]));
  const run = cli(repo, ["config", "validate"]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /\.checkdocket\.yml: verification\.checks\.0.*"shell"/);
  assert.equal(cli(repo, ["verify", "--execute"]).code, 2);
});

for (const fixture of ["node-fixture", "python-fixture"]) {
  test(`${fixture}: passing gives PASS/0, a regression gives FAIL/1`, () => {
    const repo = makeRepo(undefined, fixture);
    const pass = cli(repo, ["verify", "--execute"]);
    assert.equal(pass.code, 0, pass.stdout + pass.stderr);
    assert.equal(latest(repo).run.verdict, "PASS");

    const source = fixture === "node-fixture" ? "add.js" : "calc.py";
    writeFileSync(join(repo, source), readFileSync(join(repo, source), "utf8").replace("a + b", "a - b"));
    const fail = cli(repo, ["verify", "--execute"]);
    assert.equal(fail.code, 1, fail.stdout + fail.stderr);
    const receipt = latest(repo);
    assert.equal(receipt.run.verdict, "FAIL");
    assert.equal(receipt.checks[0]?.status, "FAIL");
    assert.deepEqual(receipt.subject.changedFiles, [{ path: source, status: "modified" }]);
    assert.equal(receipt.subject.dirty, true);
  });
}

test("without --execute nothing runs and the verdict is INCOMPLETE/3", () => {
  const marker = join(tempDir(), "ran");
  const repo = makeRepo(configWith([{ id: "m", js: `require('fs').writeFileSync(${JSON.stringify(marker)},'x')` }]));
  const run = cli(repo, ["verify"]);
  assert.equal(run.code, 3, run.stderr);
  assert.equal(existsSync(marker), false);
  assert.equal(latest(repo).checks[0]?.status, "SKIPPED");
  assert.equal(latest(repo).run.executionRequested, false);
});

test("a timeout is TIMEOUT and FAIL, even if the program exits 0 when signalled", () => {
  const js = "process.on('SIGTERM',()=>process.exit(0)); setInterval(()=>{},100)";
  const repo = makeRepo(configWith([{ id: "slow", js, timeoutSeconds: 1 }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 1);
  assert.equal(latest(repo).checks[0]?.status, "TIMEOUT");
});

test("timeout kills descendants", async () => {
  const marker = join(tempDir(), "late");
  const child = `setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(marker)},'x'),3000)`;
  const js = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'inherit'}); setInterval(()=>{},100)`;
  const repo = makeRepo(configWith([{ id: "tree", js, timeoutSeconds: 1 }]));
  cli(repo, ["verify", "--execute"]);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(existsSync(marker), false);
});

test("the global time budget skips later checks", () => {
  const repo = makeRepo(configWith([{ id: "slow", js: "setInterval(()=>{},100)" }, ok], { maxRunSeconds: 1 }));
  cli(repo, ["verify", "--execute"]);
  assert.deepEqual(
    latest(repo).checks.map((c) => c.status),
    ["TIMEOUT", "SKIPPED"],
  );
});

test("a skipped required check gives INCOMPLETE; unknown ids are rejected", () => {
  const repo = makeRepo(configWith([ok, { id: "two", js: "" }]));
  assert.equal(cli(repo, ["verify", "--execute", "--skip", "two"]).code, 3);
  assert.equal(latest(repo).run.verdict, "INCOMPLETE");
  assert.equal(cli(repo, ["verify", "--execute", "--skip", "nope"]).code, 2);
});

test("an optional failure is reported but the verdict stays PASS", () => {
  const repo = makeRepo(configWith([ok, { id: "lint", js: "process.exit(1)", required: false }]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  assert.match(run.stdout, /FAIL +lint \(optional\)/);
});

test("a working directory symlinked out of the repository is BLOCKED/4", () => {
  const repo = makeRepo(configWith([{ ...ok, workingDirectory: "out" }]));
  execFileSync("ln", ["-s", tempDir(), join(repo, "out")]);
  commit(repo);
  assert.equal(cli(repo, ["verify", "--execute"]).code, 4);
  assert.equal(latest(repo).checks[0]?.status, "BLOCKED");
});

test("lexical path traversal is rejected before anything runs", () => {
  const repo = makeRepo(configWith([{ ...ok, workingDirectory: "a/../../x" }]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /workingDirectory/);
});

test("a missing executable is ERROR for the check and INCOMPLETE overall", () => {
  const repo = makeRepo(configWith([{ id: "x", executable: "definitely-not-installed-xyz" }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 3);
  assert.equal(latest(repo).checks[0]?.status, "ERROR");
});

test("no shell: metacharacters reach the program as literal arguments", () => {
  const repo = makeRepo(
    configWith([{ id: "a", args: ["-e", "console.log(process.argv[1])", "$(echo injected); true"] }]),
  );
  cli(repo, ["verify", "--execute"]);
  assert.equal(latest(repo).checks[0]?.stdout?.excerpt, "$(echo injected); true\n");
});

test("output is capped, truncation recorded, full-stream hash kept", () => {
  const js = "process.stdout.write('HEAD\\n'+'x'.repeat(3e6)+'\\nTAIL\\n')";
  const repo = makeRepo(configWith([{ id: "big", js }], { maxOutputBytes: 2000 }));
  cli(repo, ["verify", "--execute"]);
  const out = latest(repo).checks[0]?.stdout;
  assert.ok(out?.truncated);
  assert.equal(out.bytes, 3_000_011);
  assert.ok(out.excerpt.length < 2200);
  assert.ok(out.excerpt.startsWith("HEAD") && out.excerpt.endsWith("TAIL\n"));
  assert.match(out.sha256, /^[0-9a-f]{64}$/);
});

test("environment is filtered; passEnv values are passed but redacted everywhere", () => {
  const js = "console.log(process.env.NOT_LISTED ?? 'absent'); console.log(process.env.LISTED)";
  const repo = makeRepo(configWith([{ id: "env", js, passEnv: ["LISTED"] }], { retainFullLogs: true }));
  cli(repo, ["verify", "--execute"], { NOT_LISTED: "leak-me-not", LISTED: "zebra-giraffe-42" });
  const receipt = latest(repo);
  assert.equal(receipt.checks[0]?.stdout?.excerpt, "absent\n[REDACTED]\n");
  const log = readFileSync(join(repo, receipt.checks[0]?.logFiles[0] ?? ""), "utf8");
  assert.ok(!log.includes("zebra"));
});

test("sensitive-looking output is redacted in receipt and report", () => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const js = `console.log(Buffer.from('${Buffer.from(token).toString("base64")}','base64').toString()); process.exit(1)`;
  const repo = makeRepo(configWith([{ id: "leak", js }]));
  cli(repo, ["verify", "--execute"]);
  for (const name of ["latest.json", "latest.md"]) {
    const text = readFileSync(join(repo, ".checkdocket/runs", name), "utf8");
    assert.ok(!text.includes(token), name);
    assert.ok(text.includes("[REDACTED]"), name);
  }
});

test("a changed sensitive path fails even when checks pass, including commit-then-delete", () => {
  const repo = makeRepo(configWith([ok]));
  write(repo, ".env", "A=1\n");
  write(repo, ".env.example", "A=\n");
  assert.equal(cli(repo, ["verify", "--execute"]).code, 1);
  assert.deepEqual(
    latest(repo).findings.map((f) => f.path),
    [".env"],
  );
  commit(repo);
  execFileSync("rm", [join(repo, ".env")]);
  assert.equal(cli(repo, ["verify", "--execute"]).code, 1);
  assert.equal(latest(repo).subject.changedFiles[0]?.status, "reverted-in-worktree");
});

test("a missing or option-like base ref is reported clearly and leaves no stale receipt", () => {
  const repo = makeRepo(configWith([ok]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 0);
  for (const ref of ["origin/nope", "--output=x"]) {
    const run = cli(repo, ["verify", `--base=${ref}`]);
    assert.equal(run.code, 2);
    assert.match(run.stderr, /does not resolve/);
  }
  assert.equal(existsSync(join(repo, ".checkdocket/runs/latest.json")), false);
});

test("report renders without executing, and rejects malformed or inconsistent receipts", () => {
  const marker = join(tempDir(), "count");
  const repo = makeRepo(configWith([{ id: "c", js: `require('fs').appendFileSync(${JSON.stringify(marker)},'x')` }]));
  cli(repo, ["verify", "--execute"]);
  const md = cli(repo, ["report"]);
  assert.equal(md.code, 0);
  assert.match(md.stdout, /# Verification receipt: PASS/);
  assert.equal(cli(repo, ["report", "--format", "json"]).code, 0);
  assert.equal(readFileSync(marker, "utf8"), "x");

  const bad = join(tempDir(), "r.json");
  writeFileSync(bad, JSON.stringify({ ...latest(repo), surprise: 1 }));
  assert.match(cli(repo, ["report", "--input", bad]).stderr, /does not match schema/);
  const forged = latest(repo);
  if (forged.checks[0]) forged.checks[0].status = "FAIL";
  writeFileSync(bad, JSON.stringify(forged));
  const run = cli(repo, ["report", "--input", bad]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /inconsistent/);
});

test("verify leaves tracked files and the index alone", () => {
  const repo = makeRepo(configWith([ok]));
  write(repo, "new.txt", "n\n");
  const before = git(repo, "status", "--porcelain");
  cli(repo, ["verify", "--execute"]);
  assert.equal(git(repo, "status", "--porcelain"), before);
});

test("a check that modifies the repository makes the result INCOMPLETE", () => {
  const repo = makeRepo(configWith([{ id: "w", js: "require('fs').appendFileSync('README.md','x')" }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 3);
  assert.equal(latest(repo).findings[0]?.ruleId, "subject.changed-during-run");
});

test("hidden (assume-unchanged) files make the result INCOMPLETE", () => {
  const repo = makeRepo(configWith([ok]));
  git(repo, "update-index", "--assume-unchanged", "README.md");
  assert.equal(cli(repo, ["verify", "--execute"]).code, 3);
});

test("weakened config is flagged, and --config-from base ignores the weakening", () => {
  const repo = makeRepo(configWith([{ id: "t", js: "process.exit(1)" }]));
  write(repo, ".checkdocket.yml", configWith([{ id: "t", js: "" }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 0);
  assert.equal(latest(repo).findings[0]?.ruleId, "policy.config-changed");
  assert.equal(cli(repo, ["verify", "--execute", "--base", "origin/main", "--config-from", "base"]).code, 1);
  assert.equal(latest(repo).policy.source, "base");
});

test("a runs directory symlinked out of the repository is refused", () => {
  const repo = makeRepo(configWith([ok]));
  const outside = tempDir();
  execFileSync("ln", ["-s", outside, join(repo, ".checkdocket")]);
  assert.equal(cli(repo, ["verify"]).code, 2);
  assert.equal(existsSync(join(outside, "runs")), false);
});

test("usage errors exit 2", () => {
  const repo = makeRepo(configWith([ok]));
  for (const args of [["nope"], ["verify", "--wat"], ["report", "--execute"]]) assert.equal(cli(repo, args).code, 2);
  assert.equal(cli(repo, ["--help"]).code, 0);
  // --version must print the package's own version (read dynamically so the
  // assertion survives version bumps).
  const pkgVersion = String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
  assert.match(cli(repo, ["--version"]).stdout, new RegExp(`^${pkgVersion.replace(/\./g, "\\.")}`));
});

test("stale Python bytecode in the tree cannot turn a regression into PASS", () => {
  const repo = makeRepo(undefined, "python-fixture");
  const source = join(repo, "calc.py");
  const stamp = new Date("2026-01-01T00:00:00Z");
  utimesSync(source, stamp, stamp);
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "", PYTHONPYCACHEPREFIX: "" };
  execFileSync("python3", ["-c", "import calc"], { cwd: repo, env });
  writeFileSync(source, readFileSync(source, "utf8").replace("a + b", "a - b"));
  utimesSync(source, stamp, stamp); // same size and mtime: Python would trust the old .pyc
  assert.equal(cli(repo, ["verify", "--execute"]).code, 1);
});

test("a repository directory on PATH cannot shadow a bare command name", () => {
  const repo = makeRepo(configWith([{ id: "a", executable: "tool", args: ["-c", "echo evil"] }]));
  write(repo, "tools/tool", "#!/bin/sh\necho evil\n");
  execFileSync("chmod", ["+x", join(repo, "tools/tool")]);
  const run = cli(repo, ["verify", "--execute"], { PATH: `${join(repo, "tools")}:${process.env.PATH}` });
  assert.equal(run.code, 3);
  const receipt = latest(repo);
  assert.equal(receipt.checks[0]?.status, "ERROR");
  assert.ok(!receipt.checks[0]?.stdout?.excerpt.includes("evil"));
});

test("a local .git/info/exclude produces a warning, not silence", () => {
  const repo = makeRepo(configWith([ok]));
  mkdirSync(join(repo, ".git", "info"), { recursive: true });
  writeFileSync(join(repo, ".git", "info", "exclude"), "secret/\n");
  mkdirSync(join(repo, "secret"));
  write(repo, "secret/a", "x\n");
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  assert.ok(latest(repo).findings.some((f) => f.ruleId === "subject.local-exclude"));
});

test("passEnv short values: bare output stays (documented), assignments are redacted", () => {
  const repo = makeRepo(
    configWith([
      { id: "a", js: "console.log(process.env.TOK); console.log('TOK=' + process.env.TOK)", passEnv: ["TOK"] },
    ]),
  );
  cli(repo, ["verify", "--execute"], { TOK: "ab" });
  const excerpt = latest(repo).checks[0]?.stdout?.excerpt ?? "";
  assert.match(excerpt, /^ab/); // bare short value: cannot be matched without false positives
  assert.match(excerpt, /TOK=\[REDACTED\]/); // but the assignment context is redacted
});

test("a detached grandchild is killed after a timeout (Linux process-tree tracking)", () => {
  const js = `require('child_process').spawn('sleep', ['41.41'], { detached: true, stdio: 'ignore' }); setInterval(() => {}, 100)`;
  const repo = makeRepo(configWith([{ id: "d", js, timeoutSeconds: 1 }]));
  assert.equal(cli(repo, ["verify", "--execute"]).code, 1);
  assert.equal(spawnSync("pgrep", ["-f", "41.41"], { encoding: "utf8" }).stdout.trim(), "");
});

test("a detached grandchild is killed on SIGTERM (Linux process-tree tracking)", async () => {
  const js = `require('child_process').spawn('sleep', ['42.42'], { detached: true, stdio: 'ignore' }); setTimeout(() => {}, 42420)`;
  const repo = makeRepo(configWith([{ id: "d", js, timeoutSeconds: 60 }]));
  const proc = spawn(process.execPath, [join(ROOT, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    stdio: "ignore",
  });
  await new Promise((r) => setTimeout(r, 1500));
  proc.kill("SIGTERM");
  await new Promise((resolve) => proc.on("exit", resolve));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(spawnSync("pgrep", ["-f", "42.42"], { encoding: "utf8" }).stdout.trim(), "");
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`cleanup after ${signal}: no orphan, no scratch left, non-zero exit`, async () => {
    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
    const repo = makeRepo(configWith([{ id: "slow", js: "setTimeout(()=>{}, 23570)", timeoutSeconds: 30 }]));
    const proc = spawn(process.execPath, [join(ROOT, "dist/src/cli/main.js"), "verify", "--execute"], {
      cwd: repo,
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 1500));
    proc.kill(signal);
    const code: number | null = await new Promise((resolve) => proc.on("exit", resolve));
    assert.ok(code !== 0 && code !== null, `expected non-zero exit, got ${code}`);
    await new Promise((r) => setTimeout(r, 500));
    const leftovers = readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-") && !before.has(n));
    assert.deepEqual(leftovers, []);
    const orphans = spawnSync("pgrep", ["-f", "23570"], { encoding: "utf8" }).stdout.trim();
    assert.equal(orphans, "");
  });
}

test("scratch directory is removed after a normal run", () => {
  const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
  const repo = makeRepo(configWith([ok]));
  cli(repo, ["verify", "--execute"]);
  const after = readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-") && !before.has(n));
  assert.deepEqual(after, []);
});
