import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { configWith, makeRepo, ROOT, tempDir } from "./helpers.js";

const ok = { id: "ok", js: "console.log('fine')" };
const NODE = process.execPath;
const SRC = join(ROOT, "src/executor/supervisor.c");

/** Cache-entry directory name for the current supervisor source (sha256[0:16]). */
function entryDir(cache: string): string {
  const hash = createHash("sha256").update(readFileSync(SRC)).digest("hex").slice(0, 16);
  return join(cache, `cd-supervisor-${hash}`);
}
function entryPath(cache: string): string {
  return join(entryDir(cache), "cd-supervisor");
}

/**
 * A package tree WITHOUT dist/supervisor (like an npm tarball consumer): the
 * on-demand cache tier is the only way to get a supervisor, exactly the
 * situation these tests target. Registry deps resolve through a node_modules
 * symlink (a real consumer gets them from npm at install time).
 */
function pkgTree(tag: string): string {
  const base = join(tempDir(), `pkg361-${tag}`);
  mkdirSync(base, { recursive: true });
  cpSync(join(ROOT, "dist"), join(base, "dist"), { recursive: true });
  rmSync(join(base, "dist/supervisor"), { recursive: true, force: true });
  cpSync(join(ROOT, "src"), join(base, "src"), { recursive: true });
  cpSync(join(ROOT, "package.json"), join(base, "package.json"));
  cpSync(join(ROOT, "schemas"), join(base, "schemas"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(base, "node_modules"), "dir");
  return base;
}

function freshCache(tag: string): string {
  const c = join(tempDir(), `cache361-${tag}`);
  rmSync(c, { recursive: true, force: true });
  return c;
}

function runPkg(pkg: string, repo: string, cache: string | null, envExtra: Record<string, string> = {}) {
  const env: Record<string, string> = { ...process.env, ...envExtra } as Record<string, string>;
  if (cache === null) delete env.CHECKDOCKET_CACHE_DIR;
  else env.CHECKDOCKET_CACHE_DIR = cache;
  const r = spawnSync(NODE, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    encoding: "utf8",
    timeout: 240_000,
    env,
  });
  const receiptPath = join(repo, ".checkdocket/runs/latest.json");
  const receipt = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath, "utf8")) : null;
  return { ...r, receipt };
}

const limitationFor = (receipt: { limitations?: string[] } | null) =>
  (receipt?.limitations ?? []).find((l) => l.includes("process-group only")) ?? "";

// A known-good compiled supervisor for cache-seeding scenarios (fake entries).
function goodSupervisor(tag: string): string {
  const out = join(tempDir(), `good-sup-${tag}`);
  const r = spawnSync("cc", ["-O2", "-Wall", "-o", out, SRC], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  chmodSync(out, 0o755);
  return out;
}

const hasCompiler = () => ["cc", "gcc", "clang"].some((c) => !spawnSync(c, ["--version"], { encoding: "utf8" }).error);
const skipNoCompiler = hasCompiler() ? false : "no C compiler";

// --------------------------------------------------------------- F-36-01

test("F-36-01: read-only cache directory degrades honestly — receipt written, no crash, no scratch leak", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("ro");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("ro");
  mkdirSync(cache);
  chmodSync(cache, 0o555); // read-only: nothing can be created inside
  const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
  const run = runPkg(pkg, repo, cache);
  const after = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith("checkdocket-")));
  assert.notEqual(run.status, 5, `must not die with Internal error: ${run.stderr}`);
  assert.ok(!/Internal error/.test(run.stderr), `no internal error: ${run.stderr}`);
  assert.ok(run.receipt, "a receipt must be written");
  assert.equal(run.receipt.run.verdict, "PASS", "verification itself must continue");
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(run.receipt.runner.processCleanup, "process-group-only");
  const lim = limitationFor(run.receipt);
  assert.match(lim, /cache filesystem error|cache directory unusable/);
  assert.match(lim, /EACCES/, "the errno must be preserved in the reason");
  assert.ok(!lim.includes(cache), "the receipt must not leak the absolute cache path");
  assert.deepEqual(
    [...after].filter((n) => !before.has(n)),
    [],
    "scratch directories must be cleaned up",
  );
  chmodSync(cache, 0o755);
});

test("F-36-01: missing parent directories are created; non-creatable cache paths degrade honestly", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("parents");
  const repo = makeRepo(configWith([ok]));
  // (a) deep missing parents: created owner-private, build succeeds
  const base = freshCache("parents-missing");
  rmSync(base, { recursive: true, force: true });
  const deep = join(base, "a/b/c");
  const runA = runPkg(pkg, repo, deep);
  assert.equal(runA.status, 0, runA.stderr);
  assert.equal(runA.receipt.runner.processCleanup, "subreaper-supervisor");
  assert.equal(statSync(deep).mode & 0o777, 0o700, "created cache root must be owner-private");
  // (b) non-creatable path (parent is a regular file): honest fallback, receipt written
  const blocker = join(tempDir(), `cache361-blocker-${Date.now()}`);
  writeFileSync(blocker, "not a directory\n");
  const under = join(blocker, "sub");
  const repo2 = makeRepo(configWith([ok]));
  const runB = runPkg(pkg, repo2, under);
  assert.notEqual(runB.status, 5, `no internal error: ${runB.stderr}`);
  assert.ok(runB.receipt, "receipt must be written");
  assert.equal(runB.receipt.checks[0].status, "PASS");
  assert.equal(runB.receipt.runner.processCleanup, "process-group-only");
  assert.match(limitationFor(runB.receipt), /ENOTDIR|cache directory unusable|cache filesystem error/);
  rmSync(blocker, { force: true });
});

// --------------------------------------------------------------- F-36-02

test("F-36-02: empty directory at the binary cache path is safely replaced by a rebuild", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("emptydir");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("emptydir");
  mkdirSync(entryPath(cache), { recursive: true }); // empty directory AT the binary path
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(run.receipt.runner.processCleanup, "subreaper-supervisor", "safe rebuild must restore supervision");
  const st = statSync(entryPath(cache));
  assert.ok(st.isFile(), "entry must be a regular file after rebuild");
  assert.equal(st.mode & 0o777, 0o755);
});

test("F-36-02: non-empty directory at the binary cache path is left untouched — honest fallback, no recursive delete", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("nonemptydir");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("nonemptydir");
  const dir = entryPath(cache); // a NON-EMPTY directory AT the binary path
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "unrelated.txt"), "must survive\n");
  const run = runPkg(pkg, repo, cache);
  assert.notEqual(run.status, 5, `no internal error: ${run.stderr}`);
  assert.ok(run.receipt, "receipt must be written");
  assert.equal(run.receipt.checks[0].status, "PASS", "verification continues");
  assert.equal(run.receipt.runner.processCleanup, "process-group-only");
  assert.match(limitationFor(run.receipt), /non-empty directory/);
  assert.ok(existsSync(join(dir, "unrelated.txt")), "unrelated content must never be deleted");
  const st = statSync(dir);
  assert.ok(st.isDirectory(), "the directory must still be there — nothing installed over it");
});

test("F-36-02: symlinked cache entry is replaced (link removed, target preserved); corrupt entries rebuild", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("symlink");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("symlink");
  const good = goodSupervisor("sym");
  mkdirSync(entryDir(cache), { recursive: true });
  symlinkSync(good, entryPath(cache)); // redirected cache entry
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.runner.processCleanup, "subreaper-supervisor");
  const st = statSync(entryPath(cache), { throwIfNoEntry: false });
  const lst = lstatSync(entryPath(cache));
  assert.ok(!lst.isSymbolicLink(), "entry must be a real file after recovery");
  assert.ok(existsSync(good), "the symlink target must be preserved (never destroyed)");
  assert.ok(st);
  rmSync(good, { force: true });

  // corrupt regular file (garbage + ELF-magic garbage): rejected, rebuilt
  const repo2 = makeRepo(configWith([ok]));
  const cache2 = freshCache("corrupt");
  mkdirSync(entryDir(cache2), { recursive: true });
  writeFileSync(
    entryPath(cache2),
    Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.from("GARBAGE")]),
  );
  chmodSync(entryPath(cache2), 0o755);
  const run2 = runPkg(pkg, repo2, cache2);
  assert.equal(run2.status, 0, run2.stderr);
  assert.equal(
    run2.receipt.runner.processCleanup,
    "subreaper-supervisor",
    "corrupt entry must be rebuilt, not executed",
  );
  assert.equal(statSync(entryPath(cache2)).mode & 0o777, 0o755);
});

test("F-36-02: a valid cached executable is reused without rebuild", { skip: skipNoCompiler }, () => {
  const pkg = pkgTree("reuse");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("reuse");
  const run1 = runPkg(pkg, repo, cache);
  assert.equal(run1.receipt.runner.processCleanup, "subreaper-supervisor");
  const st1 = statSync(entryPath(cache));
  const repo2 = makeRepo(configWith([ok]));
  const run2 = runPkg(pkg, repo2, cache);
  const st2 = statSync(entryPath(cache));
  assert.equal(run2.receipt.runner.processCleanup, "subreaper-supervisor");
  assert.equal(st1.mtimeMs, st2.mtimeMs, "a valid entry must not be rebuilt");
});

// --------------------------------------------------------------- F-36-03

test("F-36-03: 0777 cache entry is rejected and rebuilt to 0755 — never silently accepted", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("m0777");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("m0777");
  const good = goodSupervisor("m0777");
  mkdirSync(entryDir(cache), { recursive: true });
  cpSync(good, entryPath(cache));
  chmodSync(entryPath(cache), 0o777);
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(run.receipt.runner.processCleanup, "subreaper-supervisor");
  const st = statSync(entryPath(cache));
  assert.equal(st.mode & 0o777, 0o755, "the unsafe entry must have been replaced by a safely-permissioned build");
  assert.equal(st.mode & 0o022, 0, "final entry must not be group/other-writable");
  rmSync(good, { force: true });
});

test("F-36-03: 0666 cache entry is never executed — rejected (no owner-exec bit) and rebuilt", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("m0666");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("m0666");
  const good = goodSupervisor("m0666");
  mkdirSync(entryDir(cache), { recursive: true });
  cpSync(good, entryPath(cache));
  chmodSync(entryPath(cache), 0o666);
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.runner.processCleanup, "subreaper-supervisor", "rebuilt entry restores supervision");
  const st = statSync(entryPath(cache));
  assert.equal(st.mode & 0o777, 0o755, "the non-executable 0666 entry must never be used as-is");
  rmSync(good, { force: true });
});

test("F-36-03: group-writable cache directory is refused without being modified", { skip: skipNoCompiler }, () => {
  const pkg = pkgTree("dirperm");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("dirperm");
  mkdirSync(cache, { recursive: true });
  chmodSync(cache, 0o775); // group-writable: unsafe location, operator-owned
  const run = runPkg(pkg, repo, cache);
  assert.notEqual(run.status, 5, `no internal error: ${run.stderr}`);
  assert.ok(run.receipt, "receipt must be written");
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(run.receipt.runner.processCleanup, "process-group-only");
  const lim = limitationFor(run.receipt);
  assert.match(lim, /cache directory is unsafe/);
  assert.match(lim, /group\/other-writable/);
  assert.equal(statSync(cache).mode & 0o777, 0o775, "checkdocket must not chmod an operator-owned directory");
});

test("F-36-03: umask 000 host still produces a safely-permissioned (0755) cache binary", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("umask");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("umask");
  const cli = join(pkg, "dist/src/cli/main.js");
  const env = { ...process.env, CHECKDOCKET_CACHE_DIR: cache } as Record<string, string>;
  const r = spawnSync(
    "bash",
    ["-c", `umask 000 && exec ${JSON.stringify(NODE)} ${JSON.stringify(cli)} verify --execute`],
    {
      cwd: repo,
      encoding: "utf8",
      timeout: 240_000,
      env,
    },
  );
  assert.equal(r.status, 0, r.stderr);
  const receipt = JSON.parse(readFileSync(join(repo, ".checkdocket/runs/latest.json"), "utf8"));
  assert.equal(receipt.runner.processCleanup, "subreaper-supervisor");
  const st = statSync(entryPath(cache));
  assert.equal(
    st.mode & 0o777,
    0o755,
    `umask 000 must not yield a world-writable binary (got ${(st.mode & 0o777).toString(8)})`,
  );
});

// --------------------------------------------------------------- lifecycle

test("lifecycle: six concurrent first-use builds yield one valid, safely-permissioned cache", {
  skip: skipNoCompiler,
}, async () => {
  const pkg = pkgTree("conc");
  const cache = freshCache("conc");
  const repos = Array.from({ length: 6 }, () => makeRepo(configWith([ok])));
  const procs = repos.map((repo) =>
    spawn(NODE, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
      cwd: repo,
      stdio: "ignore",
      env: { ...process.env, CHECKDOCKET_CACHE_DIR: cache },
    }),
  );
  const exits = await Promise.all(procs.map((p) => new Promise<number | null>((res) => p.on("exit", res))));
  assert.deepEqual(exits, [0, 0, 0, 0, 0, 0], "all six concurrent first-use runs must succeed");
  for (const repo of repos) {
    const receipt = JSON.parse(readFileSync(join(repo, ".checkdocket/runs/latest.json"), "utf8"));
    assert.equal(receipt.checks[0].status, "PASS");
    assert.equal(receipt.runner.processCleanup, "subreaper-supervisor");
  }
  const st = statSync(entryPath(cache));
  assert.equal(st.mode & 0o777, 0o755);
  assert.equal(st.mode & 0o022, 0);
  const tmpLitter = readdirSync(entryDir(cache)).filter((n) => n.endsWith(".tmp"));
  assert.deepEqual(tmpLitter, [], "no temporary litter after concurrent builds");
});

test("lifecycle: missing compiler degrades honestly", () => {
  const pkg = pkgTree("nocc");
  const repo = makeRepo(configWith([ok]));
  const binDir = join(tempDir(), `nocc-bin-${Date.now()}`);
  mkdirSync(binDir, { recursive: true });
  symlinkSync(NODE, join(binDir, "node"));
  const git = ["/usr/bin/git", "/bin/git"].find((p) => existsSync(p));
  assert.ok(git);
  symlinkSync(git as string, join(binDir, "git"));
  const cache = freshCache("nocc");
  const run = runPkg(pkg, repo, cache, { PATH: binDir });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.receipt);
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(run.receipt.runner.processCleanup, "process-group-only");
  assert.match(limitationFor(run.receipt), /no usable C compiler/);
});

test("lifecycle: interrupted compilation never installs or executes a partial binary", {
  skip: skipNoCompiler,
}, async () => {
  const pkg = pkgTree("interrupt");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("interrupt");
  // A compiler shim that creates the temp output early, then stalls.
  const shim = join(tempDir(), `shim361-${Date.now()}`);
  mkdirSync(shim, { recursive: true });
  const shimPath = join(shim, "cc");
  writeFileSync(
    shimPath,
    [
      "#!/bin/sh",
      'out=""; prev=""',
      'for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done',
      'head -c 4096 /dev/urandom > "$out"',
      "sleep 8",
      "exit 0",
    ].join("\n") + "\n",
  );
  chmodSync(shimPath, 0o755);
  const env = { ...process.env, PATH: `${shim}:${process.env.PATH}`, CHECKDOCKET_CACHE_DIR: cache } as Record<
    string,
    string
  >;
  const proc = spawn(NODE, [join(pkg, "dist/src/cli/main.js"), "verify", "--execute"], {
    cwd: repo,
    stdio: "ignore",
    env,
  });
  // kill the verifier while the shim is mid-"compile"
  const killed = new Promise<number | null>((res) => proc.on("exit", res));
  setTimeout(() => proc.kill("SIGKILL"), 2500);
  await killed;
  assert.ok(!existsSync(entryPath(cache)), "no binary may exist at the cache entry path after an interrupted build");
  // Next run with the real toolchain: clean rebuild, supervision restored.
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.checks[0].status, "PASS");
  assert.equal(
    run.receipt.runner.processCleanup,
    "subreaper-supervisor",
    "the rebuilt entry must be a working supervisor",
  );
  assert.equal(statSync(entryPath(cache)).mode & 0o777, 0o755);
});

test("lifecycle: stale compile temporaries are swept; unrelated cache content is untouched", {
  skip: skipNoCompiler,
}, () => {
  const pkg = pkgTree("sweep");
  const repo = makeRepo(configWith([ok]));
  const cache = freshCache("sweep");
  const dir = entryDir(cache);
  mkdirSync(dir, { recursive: true });
  const stale = join(dir, "cd-supervisor.99999.stale.tmp");
  const keep = join(dir, "unrelated-note.txt");
  writeFileSync(stale, "old partial\n");
  writeFileSync(keep, "keep me\n");
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(stale, old, old);
  const run = runPkg(pkg, repo, cache);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.receipt.runner.processCleanup, "subreaper-supervisor");
  assert.ok(!existsSync(stale), "stale *.tmp from an interrupted build must be swept");
  assert.ok(existsSync(keep), "unrelated files in the cache dir must be untouched");
  assert.equal(statSync(entryPath(cache)).mode & 0o777, 0o755);
});
