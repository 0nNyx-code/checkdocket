import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveExecutable } from "../../src/checks/schedule.js";
import { execute } from "../../src/executor/run.js";
import { probeSubreaper, resetCleanupCache, resolveCleanup } from "../../src/executor/supervisorMode.js";
import { validateExecutable } from "../../src/utils/execFormat.js";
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

/** An ELF-magic file whose contents are a shell payload: if anything ever
 *  shell-wraps it, the proof file appears. R1-1's core regression fixture. */
function elfMagicPayload(proof: string): Buffer {
  return Buffer.concat([
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]),
    Buffer.from(`\ntouch ${proof}\necho elf-magic-executed-by-sh\n`),
  ]);
}

/** A real ELF with e_machine patched to a foreign architecture (wrong-arch corruption). */
function wrongArchElf(): Buffer {
  const b = readFileSync("/bin/true");
  const foreign = process.arch === "x64" ? 0xb7 : 0x3e; // AArch64 vs x86-64
  b.writeUInt16LE(foreign, 18);
  return b;
}

// ---------------------------------------------------------------- R1-1: format validation

test("R1-1: ELF-magic shell payload is BLOCKED and its contents never run", () => {
  const proof = join(tempDir(), "r11-payload-proof");
  const repo = makeRepo(configWith([{ id: "a", executable: "./fake-tool" }]));
  writeFileSync(join(repo, "fake-tool"), elfMagicPayload(proof));
  chmodSync(join(repo, "fake-tool"), 0o755);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 4, `expected BLOCKED exit 4, got ${run.code}: ${run.stdout}${run.stderr}`);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "BLOCKED");
  assert.match(receipt?.checks[0]?.reason ?? "", /not an ELF binary or a shebang script/);
  assert.equal(existsSync(proof), false, "ELF-magic payload was shell-executed!");
});

test("R1-1: truncated ELF (magic only) is BLOCKED", () => {
  const repo = makeRepo(configWith([{ id: "a", executable: "./truncated" }]));
  writeFileSync(
    join(repo, "truncated"),
    Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.from("GARBAGE".repeat(8))]),
  );
  chmodSync(join(repo, "truncated"), 0o755);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 4);
  assert.match(latest(repo)?.checks[0]?.reason ?? "", /not an ELF binary or a shebang script/);
});

test("R1-1: wrong-architecture ELF is BLOCKED with a host-architecture reason", () => {
  const repo = makeRepo(configWith([{ id: "a", executable: "./wrong-arch" }]));
  writeFileSync(join(repo, "wrong-arch"), wrongArchElf());
  chmodSync(join(repo, "wrong-arch"), 0o755);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 4);
  const reason = latest(repo)?.checks[0]?.reason ?? "";
  assert.match(reason, /not an ELF binary or a shebang script/);
  assert.match(reason, /e_machine/);
});

test("R1-1: empty file and bare '#!' are BLOCKED", () => {
  const repo = makeRepo(
    configWith([
      { id: "empty", executable: "./empty" },
      { id: "bang", executable: "./bare-bang" },
    ]),
  );
  writeFileSync(join(repo, "empty"), "");
  writeFileSync(join(repo, "bare-bang"), "#!");
  chmodSync(join(repo, "empty"), 0o755);
  chmodSync(join(repo, "bare-bang"), 0o755);
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 4);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "BLOCKED");
  assert.equal(receipt?.checks[1]?.status, "BLOCKED");
  assert.match(receipt?.checks[1]?.reason ?? "", /shebang has no interpreter/);
});

test("R1-1: invalid shebang (missing interpreter) fails loudly, never shell-wrapped", () => {
  const repo = makeRepo(configWith([{ id: "a", executable: "./bad-shebang.sh", args: ["never-runs"] }]));
  write(repo, "bad-shebang.sh", "#!/nonexistent-interp-r11\necho never-runs\n");
  execFileSync("chmod", ["+x", join(repo, "bad-shebang.sh")]);
  const run = cli(repo, ["verify", "--execute"]);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.stdout?.excerpt ?? "", "", "nothing may run");
  if (receipt?.runner.processCleanup === "subreaper-supervisor") {
    // The supervisor found the file but the kernel could not find its
    // interpreter: 126 = found-but-not-executable, never a shell wrap.
    assert.equal(run.code, 1);
    assert.equal(receipt?.checks[0]?.status, "FAIL");
    assert.equal(receipt?.checks[0]?.exitCode, 126);
  } else {
    // Unsupervised: libuv reports ENOENT before anything runs.
    assert.equal(receipt?.checks[0]?.status, "ERROR");
    assert.match(receipt?.checks[0]?.reason ?? "", /could not start/);
  }
});

test("R1-1: validateExecutable classifies the full fixture matrix", () => {
  const dir = tempDir();
  const fixtures: [string, Buffer | string][] = [
    ["valid-elf", readFileSync("/bin/true")],
    ["wrong-arch", wrongArchElf()],
    ["truncated", Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.from("GARBAGE")])],
    ["payload", elfMagicPayload(join(dir, "never"))],
    ["noshebang", "echo hi\n"],
    ["shebang", "#!/bin/sh\necho hi\n"],
    ["badshebang", "#!/nonexistent-x\necho hi\n"],
    ["barebang", "#!"],
    ["empty", ""],
  ];
  for (const [name, content] of fixtures) {
    const p = join(dir, name);
    writeFileSync(p, content);
    chmodSync(p, 0o755);
  }
  const v = (n: string) => validateExecutable(join(dir, n));
  assert.equal(v("valid-elf").ok, true);
  assert.equal(v("valid-elf").format, "elf");
  assert.equal(v("wrong-arch").ok, false);
  assert.match(v("wrong-arch").reason ?? "", /e_machine/);
  assert.equal(v("truncated").ok, false);
  assert.equal(v("payload").ok, false, "ELF-magic payload must not validate");
  assert.equal(v("noshebang").ok, false);
  assert.equal(v("noshebang").format, "unknown");
  assert.equal(v("shebang").ok, true);
  assert.equal(v("shebang").format, "shebang");
  assert.equal(v("badshebang").ok, true, "interpreter existence is the kernel's call; the token is present");
  assert.equal(v("barebang").ok, false);
  assert.match(v("barebang").reason ?? "", /no interpreter/);
  assert.equal(v("empty").ok, false);
  assert.equal(v("empty").format, "unknown");
});

test("R1-1: PATH lookup refuses an ELF-magic payload instead of shell-wrapping it", () => {
  const proof = join(tempDir(), "r11-path-proof");
  const dir = tempDir();
  writeFileSync(join(dir, "pretend-tool"), elfMagicPayload(proof));
  chmodSync(join(dir, "pretend-tool"), 0o755);
  const repo = makeRepo(configWith([{ id: "a", executable: "pretend-tool" }]));
  const run = cli(repo, ["verify", "--execute"], { PATH: `${dir}:${process.env.PATH}` });
  assert.equal(run.code, 4);
  assert.match(latest(repo)?.checks[0]?.reason ?? "", /not an ELF binary or a shebang script/);
  assert.equal(existsSync(proof), false, "PATH-resolved ELF-magic payload was shell-executed!");
});

test("R1-1: valid shebang on PATH runs through its interpreter", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "cdp35-tool"), "#!/bin/sh\nprintf '%s' \"$1\"\n");
  chmodSync(join(dir, "cdp35-tool"), 0o755);
  const repo = makeRepo(configWith([{ id: "a", executable: "cdp35-tool", args: ["literal $arg | ok"] }]));
  const run = cli(repo, ["verify", "--execute"], { PATH: `${dir}:${process.env.PATH}` });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(latest(repo)?.checks[0]?.stdout?.excerpt, "literal $arg | ok");
});

test("R1-1: symlinks — to ELF runs, to text is BLOCKED, dangling is ERROR", {
  skip: process.platform !== "linux" ? "linux only" : false,
}, () => {
  const repo = makeRepo(
    configWith([
      { id: "link-elf", executable: "./link-elf" },
      { id: "link-text", executable: "./link-text" },
      { id: "dangling", executable: "./dangling-link" },
    ]),
  );
  writeFileSync(join(repo, "real-tool"), readFileSync("/bin/true"));
  chmodSync(join(repo, "real-tool"), 0o755);
  write(repo, "plain-text", "echo hi\n");
  chmodSync(join(repo, "plain-text"), 0o755);
  symlinkSync("real-tool", join(repo, "link-elf"));
  symlinkSync("plain-text", join(repo, "link-text"));
  symlinkSync("nonexistent-target", join(repo, "dangling-link"));
  cli(repo, ["verify", "--execute"]);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "PASS", "symlink to a valid ELF must run");
  assert.equal(receipt?.checks[1]?.status, "BLOCKED", "symlink to shebang-less text must be refused");
  assert.equal(receipt?.checks[2]?.status, "ERROR");
});

test("R1-1: supervisor exec path is fallback-free (direct, new 126/127 contract)", { skip: skipNoSup }, () => {
  const proof = join(tempDir(), "r11-sup-proof");
  const dir = tempDir();
  const payload = join(dir, "payload");
  writeFileSync(payload, elfMagicPayload(proof));
  chmodSync(payload, 0o755);
  const truncated = join(dir, "truncated");
  writeFileSync(truncated, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 71, 65, 82, 66, 65, 71, 69]));
  chmodSync(truncated, 0o755);
  const wrongArch = join(dir, "wrong-arch");
  writeFileSync(wrongArch, wrongArchElf());
  chmodSync(wrongArch, 0o755);

  for (const f of [payload, truncated, wrongArch]) {
    const r = spawnSync(SUPERVISOR, ["--", f], { encoding: "utf8", timeout: 20_000 });
    assert.equal(r.status, 126, `${f}: expected 126 (found but not executable), got ${r.status}`);
    assert.match(r.stderr ?? "", /Exec format error/);
  }
  assert.equal(existsSync(proof), false, "supervisor shell-wrapped the ELF-magic payload!");
  const missing = spawnSync(SUPERVISOR, ["--", join(dir, "does-not-exist")], { encoding: "utf8", timeout: 20_000 });
  assert.equal(missing.status, 127, "missing executable must exit 127 (not found)");
});

test("R1-1: corrupted supervisor with ELF magic is refused by the strict gate", { skip: skipNoSup }, () => {
  // A corrupt supervisor that merely carries the ELF magic (wrong-arch copy of
  // a real binary) must fail the strict validation, not slip through to spawn.
  const base = join(tempDir(), "corrupt-elf-pkg");
  cpSync(join(ROOT, "dist"), join(base, "dist"), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(base, "package.json"));
  cpSync(join(ROOT, "schemas"), join(base, "schemas"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(base, "node_modules"), "dir");
  writeFileSync(join(base, "dist", "supervisor", "cd-supervisor"), wrongArchElf());
  chmodSync(join(base, "dist", "supervisor", "cd-supervisor"), 0o755);

  const repo = makeRepo(configWith([ok]));
  const e = { ...process.env };
  delete e.CHECKDOCKET_NO_SUPERVISOR;
  const run = spawnSync(process.execPath, [join(base, "dist", "src", "cli", "main.js"), "verify", "--execute"], {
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
    receipt?.limitations.some((l) => l.includes("not a valid ELF executable")),
    "limitation must name the strict-validation refusal",
  );
});

// ---------------------------------------------------------------- R1-2: TOCTOU

test("R1-2: supervised path — a file replaced after validation cannot be shell-wrapped", async () => {
  const proof = join(tempDir(), "r12-toctou-proof");
  const repo = makeRepo();
  const victim = join(repo, "victim");
  writeFileSync(victim, "#!/bin/sh\necho original-ran\n");
  chmodSync(victim, 0o755);
  const decision = resolveExecutable(repo, repo, "./victim", "/usr/bin:/bin");
  assert.ok(!("status" in decision), "victim must resolve as a valid shebang script");
  if ("status" in decision) return;
  // Adversarial replacement AFTER validation, BEFORE execution.
  writeFileSync(victim, elfMagicPayload(proof));
  const saved = process.env.CHECKDOCKET_NO_SUPERVISOR;
  delete process.env.CHECKDOCKET_NO_SUPERVISOR;
  resetCleanupCache();
  try {
    const res = await execute({
      executable: decision.path,
      args: [],
      cwd: repo,
      env: { PATH: "/usr/bin:/bin" },
      timeoutMs: 10_000,
      maxOutputBytes: 4096,
      retainFullLogs: false,
      secrets: [],
      secretKeys: [],
    });
    assert.ok(res.supervised, "this test requires the supervised path");
    // The supervisor validated the REPLACED file through its own descriptor and
    // refused it (ENOEXEC): the payload must not have run.
    assert.notEqual(res.exitCode, 0);
    assert.equal(existsSync(proof), false, "replaced ELF-magic payload was shell-executed under supervision!");
  } finally {
    if (saved !== undefined) process.env.CHECKDOCKET_NO_SUPERVISOR = saved;
    resetCleanupCache();
  }
});

test("R1-2: unsupervised path — documented residual: replaced file can still be shell-wrapped", async () => {
  // This test PINS a documented residual limitation (trust-boundary.md, R1-2):
  // in process-group-only mode libuv spawns via execvp, so a file replaced
  // between validation and spawn can hit the ENOEXEC /bin/sh fallback. If a
  // future libuv removes the fallback, this test will fail — update the docs
  // accordingly (the residual would be gone, which is an improvement).
  const proof = join(tempDir(), "r12-residual-proof");
  const repo = makeRepo();
  const victim = join(repo, "victim2");
  writeFileSync(victim, "#!/bin/sh\necho original-ran\n");
  chmodSync(victim, 0o755);
  const decision = resolveExecutable(repo, repo, "./victim2", "/usr/bin:/bin");
  assert.ok(!("status" in decision));
  if ("status" in decision) return;
  writeFileSync(victim, elfMagicPayload(proof));
  const saved = process.env.CHECKDOCKET_NO_SUPERVISOR;
  process.env.CHECKDOCKET_NO_SUPERVISOR = "1";
  resetCleanupCache();
  try {
    const res = await execute({
      executable: decision.path,
      args: [],
      cwd: repo,
      env: { PATH: "/usr/bin:/bin" },
      timeoutMs: 10_000,
      maxOutputBytes: 4096,
      retainFullLogs: false,
      secrets: [],
      secretKeys: [],
    });
    assert.equal(res.supervised, false);
    assert.equal(
      existsSync(proof),
      true,
      "documented residual behavior changed — review docs/trust-boundary.md (R1-2)",
    );
  } finally {
    if (saved === undefined) delete process.env.CHECKDOCKET_NO_SUPERVISOR;
    else process.env.CHECKDOCKET_NO_SUPERVISOR = saved;
    resetCleanupCache();
  }
});

// ---------------------------------------------------------------- R4-1: probe hardening

test("R4-1: probe rejects a do-nothing fake supervisor (returns 0, runs nothing)", { skip: skipNoSup }, () => {
  const stub = join(tempDir(), "nothing-fake.sh");
  writeFileSync(stub, "#!/bin/sh\nexit 0\n");
  chmodSync(stub, 0o755);
  assert.equal(probeSubreaper(stub), false, "do-nothing fake must fail the hardened probe");
});

test("R4-1: probe rejects a fake that hard-codes the expected exit status but runs nothing", {
  skip: skipNoSup,
}, () => {
  const stub = join(tempDir(), "status42-fake.sh");
  writeFileSync(stub, "#!/bin/sh\nexit 42\n");
  chmodSync(stub, 0o755);
  assert.equal(probeSubreaper(stub), false, "exit-42-only fake must fail the hardened probe");
});

test("R4-1: probe leaves no marker processes or probe directories", { skip: skipNoSup }, () => {
  probeSubreaper(SUPERVISOR); // real supervisor: pass
  const stub = join(tempDir(), "cleanup-fake.sh");
  writeFileSync(stub, "#!/bin/sh\nexit 0\n");
  chmodSync(stub, 0o755);
  probeSubreaper(stub); // fake: fail
  assert.equal(pgrep("cdprobe"), "", "probe marker process lingered");
  const leftovers = readdirSync(tmpdir()).filter((n) => n.startsWith("cdprobe"));
  assert.deepEqual(leftovers, [], "probe directories lingered");
});

test("R4-1: probe rejects a supervisor with prctl removed (simulated blocked subreaper)", {
  skip:
    process.platform !== "linux"
      ? "linux only"
      : spawnSync("cc", ["--version"], { encoding: "utf8" }).error
        ? "no C compiler to build the variant"
        : false,
}, () => {
  const dir = tempDir();
  const src = readFileSync(join(ROOT, "src/executor/supervisor.c"), "utf8").replace(
    "prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0)",
    "0", // never call prctl: subreaper reparenting cannot happen
  );
  const c = join(dir, "noprctl.c");
  const bin = join(dir, "noprctl");
  writeFileSync(c, src);
  const cc = spawnSync("cc", ["-O2", "-w", "-o", bin, c], { encoding: "utf8", timeout: 60_000 });
  assert.equal(cc.status, 0, cc.stderr);
  assert.equal(probeSubreaper(bin), false, "prctl-less supervisor must fail the probe (honest degradation)");
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- R5-1: packaging

const pkgVersion = String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);

function packTarball(): { dir: string; tgz: string } {
  const dir = tempDir();
  const r = spawnSync("npm", ["pack", "--ignore-scripts", "--pack-destination", dir], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(r.status, 0, `npm pack failed: ${r.stderr}`);
  const tgz = readdirSync(dir).filter((n) => n.endsWith(".tgz"));
  assert.equal(tgz.length, 1, "expected exactly one tarball");
  return { dir, tgz: join(dir, tgz[0] as string) };
}

function extract(tgz: string): string {
  const dir = tempDir();
  const r = spawnSync("tar", ["-xzf", tgz, "-C", dir], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  return join(dir, "package");
}

test("R5-1: tarball contains every runtime module; no tests, no prebuilt supervisor", () => {
  const { tgz } = packTarball();
  const pkg = extract(tgz);
  // Every compiled module the CLI imports at runtime must be present.
  for (const rel of [
    "dist/src/cli/main.js",
    "dist/src/commands/index.js",
    "dist/src/core/verify.js",
    "dist/src/checks/schedule.js",
    "dist/src/executor/run.js",
    "dist/src/executor/supervisorMode.js",
    "dist/src/executor/processTree.js",
    "dist/src/utils/execFormat.js",
    "dist/src/receipts/verdict.js",
    "dist/src/receipts/validate.js",
    "dist/src/config/load.js",
    "dist/src/git/inspect.js",
    "dist/src/policy/evaluate.js",
    "dist/src/reporters/markdown.js",
  ]) {
    assert.ok(existsSync(join(pkg, rel)), `tarball is missing ${rel}`);
  }
  // Runtime assets.
  assert.ok(existsSync(join(pkg, "schemas/verification-receipt.v1.schema.json")));
  assert.ok(existsSync(join(pkg, "schemas/config.v1.schema.json")));
  // Host-specific and test artifacts must NOT ship.
  assert.ok(!existsSync(join(pkg, "dist/tests")), "compiled tests must not ship");
  assert.ok(!existsSync(join(pkg, "dist/supervisor")), "prebuilt supervisor must not ship (host-built)");
  // The bin entry must be present, executable, with a shebang.
  const binPath = join(pkg, "dist/src/cli/main.js");
  assert.match(readFileSync(binPath, "utf8").split("\n")[0] ?? "", /^#!\/usr\/bin\/env node/);
  assert.ok((statSync(binPath).mode & 0o111) !== 0, "bin must be executable");
  const pkgJson = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  assert.equal(pkgJson.bin.checkdocket, "dist/src/cli/main.js");
  assert.equal(pkgJson.version, pkgVersion);
});

test("R5-1: installed-from-tarball CLI runs --version and a real verification", () => {
  const { tgz } = packTarball();
  const pkg = extract(tgz);
  // Registry dependencies would be installed by npm for a real consumer; for
  // this hermetic test we link the repo's node_modules (same versions).
  symlinkSync(join(ROOT, "node_modules"), join(pkg, "node_modules"), "dir");
  const cache = mkdtempSync(join(tmpdir(), "cdp35-cache-"));
  const env = { CHECKDOCKET_CACHE_DIR: cache };

  const version = spawnSync(process.execPath, [join(pkg, "dist/src/cli/main.js"), "--version"], {
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, ...env },
  });
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout.trim(), pkgVersion);

  const repo = makeRepo(configWith([ok]));
  const run = spawnSync(process.execPath, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, ...env },
  });
  assert.equal(run.status, 0, run.stderr);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "PASS");
  assert.equal(receipt?.tool.version, pkgVersion);
  rmSync(cache, { recursive: true, force: true });
});

test("R5-1: consumer without a packaged supervisor gets one built on demand, honestly reported", () => {
  const { tgz } = packTarball();
  const pkg = extract(tgz);
  symlinkSync(join(ROOT, "node_modules"), join(pkg, "node_modules"), "dir");
  assert.ok(!existsSync(join(pkg, "dist/supervisor")), "tarball must not carry a supervisor");
  const cache = mkdtempSync(join(tmpdir(), "cdp35-onbuild-"));
  const repo = makeRepo(configWith([ok]));
  const run = spawnSync(process.execPath, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, CHECKDOCKET_CACHE_DIR: cache },
  });
  assert.equal(run.status, 0, run.stderr);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "PASS");
  const hasCompiler = ["cc", "gcc", "clang"].some((c) => !spawnSync(c, ["--version"], { encoding: "utf8" }).error);
  if (hasCompiler) {
    assert.equal(receipt?.runner.processCleanup, "subreaper-supervisor", "on-demand build must enable supervision");
    const built = readdirSync(cache, { recursive: true }).map(String);
    assert.ok(
      built.some((p) => p.endsWith("cd-supervisor")),
      "supervisor must be cached for reuse",
    );
  } else {
    assert.equal(receipt?.runner.processCleanup, "process-group-only");
    assert.ok(
      receipt?.limitations.some((l) => l.includes("no usable C compiler")),
      "honest fallback reason required",
    );
  }
  rmSync(cache, { recursive: true, force: true });
});

test("R5-1: host without a C compiler degrades honestly to process-group-only", () => {
  const { tgz } = packTarball();
  const pkg = extract(tgz);
  symlinkSync(join(ROOT, "node_modules"), join(pkg, "node_modules"), "dir");
  // A PATH containing git (needed by verify) but no C compiler.
  const binDir = tempDir();
  const gitPath = ["/usr/bin/git", "/bin/git"].find((p) => existsSync(p));
  assert.ok(gitPath, "this test needs git on the system PATH");
  symlinkSync(gitPath as string, join(binDir, "git"));
  const cache = mkdtempSync(join(tmpdir(), "cdp35-nocc-"));
  const repo = makeRepo(configWith([ok]));
  const run = spawnSync(process.execPath, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, PATH: binDir, CHECKDOCKET_CACHE_DIR: cache },
  });
  assert.equal(run.status, 0, `check must still run unsupervised: ${run.stderr}`);
  const receipt = latest(repo);
  assert.equal(receipt?.checks[0]?.status, "PASS");
  assert.equal(receipt?.runner.processCleanup, "process-group-only");
  assert.ok(
    receipt?.limitations.some((l) => l.includes("no usable C compiler")),
    "fallback must name the missing compiler",
  );
  rmSync(cache, { recursive: true, force: true });
});

// ---------------------------------------------------------------- R2-1: receipt semantics

test("R2-1: legitimate exit 137 vs real SIGKILL — supervised decode, no false supervisor-killed finding", () => {
  const repo = makeRepo(
    configWith([
      { id: "exit137", js: "process.exit(137);" },
      { id: "realsigkill", js: "process.kill(process.pid,'SIGKILL'); setTimeout(()=>{},5000);" },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"], { CHECKDOCKET_NO_SUPERVISOR: "" });
  assert.equal(run.code, 1);
  const receipt = latest(repo);
  const supervised = receipt?.runner.processCleanup === "subreaper-supervisor";
  // Neither case is a supervisor death.
  assert.ok(!receipt?.findings.some((f) => f.ruleId === "run.supervisor-killed"));
  const exit137 = receipt?.checks[0];
  const realkill = receipt?.checks[1];
  assert.equal(exit137?.status, "FAIL");
  assert.equal(realkill?.status, "FAIL");
  if (supervised) {
    // The single exit-code channel decodes both to SIGKILL (documented ambiguity).
    assert.equal(exit137?.exitCode, 137);
    assert.equal(exit137?.signal, "SIGKILL");
    assert.equal(realkill?.exitCode, 137);
    assert.equal(realkill?.signal, "SIGKILL");
  } else {
    // Unsupervised: Node reports the real signal directly; a voluntary exit
    // stays a plain exit code. The two cases are distinguishable.
    assert.equal(exit137?.signal, null);
    assert.equal(exit137?.reason, "exit code 137");
    assert.equal(realkill?.signal, "SIGKILL");
  }
});

// ---------------------------------------------------------------- R3-1: CLI signals

const slowCheck = (mark: string) =>
  `require('child_process').spawn('sleep',['${mark}'],{detached:true,stdio:'ignore'}); setTimeout(()=>{},60000);`;

for (const [sigName, mark] of [
  ["SIGINT", "61.01"],
  ["SIGQUIT", "61.02"],
  ["SIGHUP", "61.03"],
] as const) {
  test(`R3-1: ${sigName} stops gracefully — receipt names the signal, exit 3, orphan killed`, async () => {
    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
    const repo = makeRepo(configWith([{ id: "slow", js: slowCheck(mark), timeoutSeconds: 60 }]));
    const proc = spawn(process.execPath, [join(ROOT, "dist/src/cli/main.js"), "verify", "--execute"], {
      cwd: repo,
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 1500));
    proc.kill(sigName);
    const code = await new Promise<number | null>((resolve) => proc.on("exit", resolve));
    assert.equal(code, 3, `expected graceful INCOMPLETE exit 3, got ${code}`);
    const receipt = latest(repo);
    assert.equal(receipt?.run.verdict, "INCOMPLETE");
    const finding = receipt?.findings.find((f) => f.ruleId === "run.interrupted");
    assert.ok(finding, "run.interrupted finding missing");
    assert.equal(finding?.severity, "incomplete");
    assert.ok(finding?.message.includes(sigName), `finding must attribute ${sigName}: ${finding?.message}`);
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(await pgrepGone(`sleep ${mark}`), `orphan survived ${sigName}`);
    killpat(`sleep ${mark}`);
    const leftovers = readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-") && !before.has(n));
    assert.deepEqual(leftovers, [], "scratch directory leaked");
  });
}

test("R3-1: SIGKILL to the CLI leaves no receipt; the supervisor backstop still kills the check", {
  timeout: 60_000,
}, async () => {
  const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
  const mark = "61.04";
  const repo = makeRepo(configWith([{ id: "slow", js: slowCheck(mark), timeoutSeconds: 3 }]));
  const proc = spawn(process.execPath, [join(ROOT, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    stdio: "ignore",
  });
  await new Promise((r) => setTimeout(r, 1500));
  proc.kill("SIGKILL");
  await new Promise((resolve) => proc.on("exit", resolve));
  assert.equal(
    existsSync(join(repo, ".checkdocket/runs/latest.json")),
    false,
    "a SIGKILLed verifier writes no receipt",
  );
  // Backstop fires at check timeout + 2 s; poll until the orphan is gone.
  let orphan = "alive";
  for (let i = 0; i < 24 && orphan; i++) {
    await new Promise((r) => setTimeout(r, 500));
    orphan = pgrep(`sleep ${mark}`);
  }
  assert.equal(orphan, "", "backstop did not kill the check after verifier SIGKILL");
  killpat(`sleep ${mark}`);
  // Documented limitation: the verifier's scratch directory leaks on SIGKILL.
  const leaked = readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-") && !before.has(n));
  for (const n of leaked) rmSync(join(tmpdir(), n), { recursive: true, force: true });
});

// ---------------------------------------------------------------- cleanup-mode coherence

test("resolveCleanup stays the single source of truth after the Phase 3.5 changes", () => {
  const d = resolveCleanup();
  if (d.mode === "subreaper-supervisor") {
    assert.ok(d.path, "supervised mode must carry a path");
    assert.ok(existsSync(d.path as string));
    assert.equal(validateExecutable(d.path as string).ok, true, "resolved supervisor must pass strict validation");
  } else {
    assert.equal(d.path, null);
    assert.ok(d.reason, "fallback mode must carry a reason");
  }
});
