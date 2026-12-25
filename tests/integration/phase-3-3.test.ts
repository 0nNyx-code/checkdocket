import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { probeSubreaper, resetCleanupCache, resolveCleanup } from "../../src/executor/supervisorMode.js";
import { cli, configWith, latest, makeRepo, ROOT, tempDir, write } from "./helpers.js";

const ok = { id: "ok", js: "console.log('fine')" };
const SUPERVISOR = join(ROOT, "dist/supervisor/cd-supervisor");
const hasSupervisor = existsSync(SUPERVISOR);
const skipNoSup = hasSupervisor ? false : "supervisor binary not built";

const pgrep = (pattern: string) => spawnSync("pgrep", ["-f", pattern], { encoding: "utf8" }).stdout.trim();
const killpat = (pattern: string) => spawnSync("pkill", ["-f", pattern], { encoding: "utf8" });

/** Process teardown can lag the parent's exit by a few milliseconds on a busy
 *  runner; poll briefly so a transient /proc artifact cannot false-fail a
 *  sweep assertion. A truly surviving orphan still fails after the window. */
const pgrepGone = async (pattern: string, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!pgrep(pattern)) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
};

// ---------------------------------------------------------------- F-01: executable format

test("F-01: ELF executable runs (control)", () => {
  const repo = makeRepo(configWith([{ id: "a", executable: "/bin/echo", args: ["hello-elf"] }]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  assert.equal(latest(repo)?.checks[0]?.stdout?.excerpt, "hello-elf\n");
});

test("F-01: shebang script runs through its interpreter; arguments stay literal", () => {
  const repo = makeRepo(
    configWith([
      {
        id: "a",
        executable: "./echo-arg.sh",
        args: ["a b;c $(echo injected) | pipe &"],
      },
    ]),
  );
  write(repo, "echo-arg.sh", "#!/bin/sh\nprintf '%s' \"$1\"\n");
  execFileSync("chmod", ["+x", join(repo, "echo-arg.sh")]);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0, run.stderr);
  // The argument reached the script as one literal argv element: no shell
  // interpretation happened inside the script's own argument handling.
  assert.equal(latest(repo)?.checks[0]?.stdout?.excerpt, "a b;c $(echo injected) | pipe &");
});

test("F-01: shebang-less executable is BLOCKED and never shell-wrapped", () => {
  const proof = join(tempDir(), "f01-proof");
  const repo = makeRepo(configWith([{ id: "a", executable: "./not-a-program" }]));
  write(repo, "not-a-program", `touch ${proof}\necho executed\n`);
  execFileSync("chmod", ["+x", join(repo, "not-a-program")]);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 4, `expected BLOCKED exit 4, got ${run.code}: ${run.stdout}${run.stderr}`);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "BLOCKED");
  assert.match(receipt?.checks[0]?.reason ?? "", /not an ELF binary or a shebang script/);
  assert.equal(existsSync(proof), false, "shebang-less file contents were shell-executed!");
});

test("F-01: PATH lookup refuses an unknown-format first match instead of shadowing", () => {
  const dir = tempDir();
  write(dir, "pretend-tool", "echo should-not-run\n");
  execFileSync("chmod", ["+x", join(dir, "pretend-tool")]);
  const repo = makeRepo(configWith([{ id: "a", executable: "pretend-tool" }]));
  const run = cli(repo, ["verify", "--execute"], { PATH: `${dir}:${process.env.PATH}` });
  assert.equal(run.code, 4);
  assert.match(latest(repo)?.checks[0]?.reason ?? "", /not an ELF binary or a shebang script/);
});

test("F-01: corrupted supervisor binary is refused; check runs unsupervised and honestly", { skip: skipNoSup }, () => {
  const proof = join(tempDir(), "corrupt-sup-proof");
  // Mirror the repo layout so meta.js's <root>/dist/src/utils depth holds:
  // base/dist/..., base/package.json, base/node_modules -> real one.
  const base = join(tempDir(), "corrupt-pkg");
  cpSync(join(ROOT, "dist"), join(base, "dist"), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(base, "package.json"));
  cpSync(join(ROOT, "schemas"), join(base, "schemas"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(base, "node_modules"), "dir");
  const dist = join(base, "dist");
  writeFileSync(join(dist, "supervisor", "cd-supervisor"), `touch ${proof}\necho corrupted\n`);
  chmodSync(join(dist, "supervisor", "cd-supervisor"), 0o755);

  const repo = makeRepo(configWith([ok]));
  const e = { ...process.env };
  delete e.CHECKDOCKET_NO_SUPERVISOR;
  const run = spawnSync(process.execPath, [join(dist, "src", "cli", "main.js"), "verify", "--execute"], {
    cwd: repo,
    encoding: "utf8",
    timeout: 60_000,
    env: e,
  });
  assert.equal(run.status, 0, run.stderr);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "PASS");
  assert.equal(receipt?.runner.processCleanup, "process-group-only");
  assert.ok(
    receipt?.limitations.some((l) => l.includes("not an ELF executable")),
    "limitation must name the format refusal",
  );
  assert.equal(existsSync(proof), false, "corrupted supervisor text was shell-executed!");
});

// ---------------------------------------------------------------- F-02: supervisor death detection

test("F-02: hostile check killing the supervisor yields run.supervisor-killed and a non-PASS verdict", () => {
  const repo = makeRepo(
    configWith([
      {
        id: "d",
        js: "const{spawn}=require('child_process'); spawn('sleep',['99.55'],{detached:true,stdio:'ignore'}); try{process.kill(process.ppid,'SIGKILL')}catch(e){} process.exit(0);",
      },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"]);
  assert.notEqual(run.code, 0);
  const receipt = latest(repo);
  assert.notEqual(receipt?.run.verdict, "PASS", "hostile supervisor kill must never be PASS");
  const finding = receipt?.findings.find((f) => f.ruleId === "run.supervisor-killed");
  assert.ok(finding, "run.supervisor-killed finding missing");
  assert.equal(finding?.severity, "incomplete");
  assert.match(finding?.message ?? "", /cleanup of detached descendants cannot be established/);
  // Documented F-02 limitation: the detached grandchild may survive; clean it up.
  const orphan = pgrep("99.55");
  if (orphan) killpat("99.55");
});

// ---------------------------------------------------------------- F-03: signal coverage

for (const signal of ["SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT"] as const) {
  test(`F-03: ${signal} to the supervisor forwards, escalates and sweeps`, { skip: skipNoSup }, async () => {
    const mark = `95${signal === "SIGTERM" ? 1 : signal === "SIGINT" ? 2 : signal === "SIGHUP" ? 3 : 4}`;
    const proc = spawn(SUPERVISOR, [
      "--",
      process.execPath,
      "-e",
      `require('child_process').spawn('sleep',['${mark}'],{detached:true,stdio:'ignore'}); setTimeout(()=>{},30000);`,
    ]);
    // Give the check time to spawn its detached grandchild, then signal.
    await new Promise((r) => setTimeout(r, 800));
    proc.kill(signal);
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) =>
      proc.on("exit", (code, sig) => res({ code, signal: sig })),
    );
    // The command died from the forwarded SIGTERM (143); the supervisor exits
    // with the command's status once its sweep is done.
    assert.equal(result.code, 143, `supervisor exit code ${result.code} (signal ${result.signal})`);
    assert.ok(await pgrepGone(mark), `detached orphan survived ${signal}`);
    killpat(mark);
  });
}

// ---------------------------------------------------------------- F-04: backstop contract

test("F-04: backstop timeout exits 124 and the command is dead", { skip: skipNoSup }, async () => {
  const r = spawnSync(SUPERVISOR, ["--timeout-ms", "200", "--", "sleep", "30"], { timeout: 20_000 });
  assert.equal(r.status, 124, `expected documented backstop exit 124, got ${r.status}`);
  // Anchored so unrelated processes whose cmdline contains "sleep 30" (e.g. "sleep 300")
  // cannot produce a false match on this host.
  assert.ok(await pgrepGone("^sleep 30$"), "backstop-killed command survived");
});

test("F-04: normal exit codes still propagate unchanged", { skip: skipNoSup }, () => {
  const r = spawnSync(SUPERVISOR, ["--", "/bin/sh", "-c", "exit 42"], { timeout: 10_000 });
  assert.equal(r.status, 42);
  const g = spawnSync(SUPERVISOR, ["--", "/bin/sh", "-c", "kill -TERM $$"], { timeout: 10_000 });
  assert.equal(g.status, 143);
});

// ---------------------------------------------------------------- F-05: runtime subreaper verification

test("F-05: probe accepts the real supervisor and rejects a fake one, cleaning up after itself", {
  skip: skipNoSup,
}, () => {
  assert.equal(probeSubreaper(SUPERVISOR), true, "real supervisor must pass the runtime probe");

  const stub = join(tempDir(), "fake-supervisor.sh");
  writeFileSync(
    stub,
    [
      "#!/bin/sh",
      "# fake supervisor: no subreaper, no sweep — just run the command",
      'while [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done',
      '[ "$1" = "--" ] && shift',
      'exec "$@"',
    ].join("\n") + "\n",
  );
  execFileSync("chmod", ["+x", stub]);
  assert.equal(probeSubreaper(stub), false, "fake supervisor must fail the runtime probe");
  // The probe kills its own marker process; nothing named cdprobe may linger.
  assert.equal(pgrep("cdprobe"), "");
});

test("F-05: resolveCleanup reflects env switch and reason honestly", () => {
  const saved = process.env.CHECKDOCKET_NO_SUPERVISOR;
  try {
    process.env.CHECKDOCKET_NO_SUPERVISOR = "1";
    resetCleanupCache();
    const d = resolveCleanup();
    assert.equal(d.mode, "process-group-only");
    assert.equal(d.path, null);
    assert.match(d.reason ?? "", /CHECKDOCKET_NO_SUPERVISOR/);
  } finally {
    if (saved === undefined) delete process.env.CHECKDOCKET_NO_SUPERVISOR;
    else process.env.CHECKDOCKET_NO_SUPERVISOR = saved;
    resetCleanupCache();
  }
});

test("F-05: receipt cleanup mode matches the decision actually used", () => {
  const repo = makeRepo(configWith([ok]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  const receipt = latest(repo);
  const decision = resolveCleanup();
  assert.equal(receipt?.runner.processCleanup, decision.mode);
  if (decision.mode === "process-group-only" && decision.reason) {
    assert.ok(receipt?.limitations.some((l) => l.includes("process-group only")));
  }
});
