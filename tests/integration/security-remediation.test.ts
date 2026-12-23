import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cli, configWith, latest, makeRepo, ROOT, write } from "./helpers.js";

const ok = { id: "ok", js: "console.log('fine')" };
const SUPERVISOR = join(ROOT, "dist/supervisor/cd-supervisor");
const hasSupervisor = existsSync(SUPERVISOR);
const skipNoSupervisor = hasSupervisor ? false : "subreaper supervisor not built (needs Linux + a C compiler)";

const pgrep = (pattern: string) => spawnSync("pgrep", ["-f", pattern], { encoding: "utf8" }).stdout.trim();

// ---------------------------------------------------------------- CD-REV-002

test("CD-REV-002: token-shaped filename is redacted in the JSON receipt and Markdown report", () => {
  const token = `ghp_${"a1B2".repeat(9)}`; // fake, assembled at runtime
  const repo = makeRepo(configWith([ok]));
  write(repo, `leaked-${token}.txt`, "x\n");
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  const receiptText = readFileSync(join(repo, ".checkdocket/runs/latest.json"), "utf8");
  const mdText = readFileSync(join(repo, ".checkdocket/runs/latest.md"), "utf8");
  assert.ok(!receiptText.includes(token), "raw token leaked into the JSON receipt");
  assert.ok(!mdText.includes(token), "raw token leaked into the Markdown report");
  assert.ok(receiptText.includes("[REDACTED]"));
  const receipt = JSON.parse(receiptText);
  assert.equal(receipt.subject.changedFiles.length, 1);
  assert.equal(receipt.subject.changedFiles[0]?.status, "added");
});

test("CD-REV-002: ordinary filenames are not masked", () => {
  const repo = makeRepo(configWith([ok]));
  write(repo, "src/app.ts", "x\n");
  write(repo, "README.md", "updated\n");
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  const receipt = latest(repo);
  const paths = receipt.subject.changedFiles.map((f) => f.path).sort();
  assert.deepEqual(paths, ["README.md", "src/app.ts"]);
});

test("CD-REV-002: sensitive-path policy still fires on a change whose path gets redacted", () => {
  // The policy is evaluated on RAW paths internally; only the serialized receipt is redacted.
  const token = `ghp_${"a1B2".repeat(9)}`;
  const repo = makeRepo(
    configWith([ok], { changePolicy: { sensitivePathPatterns: ["**/creds-*"], onSensitive: "fail" } }),
  );
  write(repo, `creds-${token}.txt`, "x\n");
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 1, "policy must fail the run");
  const receipt = latest(repo);
  const finding = receipt.findings.find((f) => f.ruleId === "policy.sensitive-path");
  assert.ok(finding, "policy finding missing");
  assert.ok(!JSON.stringify(finding).includes(token), "finding path not redacted");
});

test("CD-REV-002: filenames with newlines/quotes stay safe in JSON and Markdown", () => {
  const repo = makeRepo(configWith([ok]));
  write(repo, 'wei"rd\nname.txt', "x\n");
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  const receipt = latest(repo);
  assert.equal(receipt.subject.changedFiles.length, 1);
  const md = readFileSync(join(repo, ".checkdocket/runs/latest.md"), "utf8");
  // code() collapses newlines: the literal newline must not appear inside the path text
  assert.ok(md.includes('wei"rd name.txt'), "newline not collapsed in Markdown");
  assert.ok(!md.includes('wei"rd\nname.txt'));
});

// ---------------------------------------------------------------- CD-REV-001

test("CD-REV-001: receipt records the cleanup mode", () => {
  const repo = makeRepo(configWith([ok]));
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  const receipt = latest(repo);
  assert.ok(["subreaper-supervisor", "process-group-only"].includes(receipt.runner.processCleanup ?? ""));
  if (hasSupervisor) assert.equal(receipt.runner.processCleanup, "subreaper-supervisor");
});

test("CD-REV-001: setsid grandchild + immediate process.exit(0) leaves no orphan", { skip: skipNoSupervisor }, () => {
  const repo = makeRepo(
    configWith([
      {
        id: "d",
        js: "require('child_process').spawn('sleep', ['91.11'], { detached: true, stdio: 'ignore' }); process.exit(0);",
      },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  // The CLI only returns after the supervisor exits, and the supervisor sweeps before exiting.
  assert.equal(pgrep("91.11"), "", "detached grandchild survived");
});

test("CD-REV-001: double-fork daemon is swept", { skip: skipNoSupervisor }, () => {
  const repo = makeRepo(
    configWith([
      {
        id: "d",
        js: "require('child_process').spawn('sh', ['-c', 'sleep 92.22 & exit 0'], { detached: true, stdio: 'ignore' }); setTimeout(() => {}, 400);",
      },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  assert.equal(pgrep("92.22"), "", "double-fork daemon survived");
});

test("CD-REV-001: an unrelated process is never touched", { skip: skipNoSupervisor }, () => {
  const unrelated = spawn("sleep", ["93.33"], { detached: true, stdio: "ignore" });
  const repo = makeRepo(
    configWith([
      {
        id: "d",
        js: "require('child_process').spawn('sleep', ['93.99'], { detached: true, stdio: 'ignore' }); process.exit(0);",
      },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"]);
  assert.equal(run.code, 0);
  assert.equal(unrelated.exitCode, null, "unrelated process was killed");
  assert.equal(pgrep("93.99"), "");
  unrelated.kill("SIGKILL");
});

test("CD-REV-001: fallback mode keeps group cleanup and reports it honestly", () => {
  const repo = makeRepo(
    configWith([
      {
        id: "d",
        js: "require('child_process').spawn('sleep', ['94.44'], { stdio: 'ignore' }); setTimeout(() => {}, 30000);",
        timeoutSeconds: 1,
      },
    ]),
  );
  const run = cli(repo, ["verify", "--execute"], { CHECKDOCKET_NO_SUPERVISOR: "1" });
  assert.equal(run.code, 1);
  const receipt = latest(repo);
  assert.equal(receipt.checks[0]?.status, "TIMEOUT");
  assert.equal(receipt.runner.processCleanup, "process-group-only");
  assert.ok(
    receipt.limitations.some((l) => l.includes("process-group only")),
    "fallback must add the documented limitation",
  );
  assert.equal(pgrep("94.44"), "", "in-group child survived fallback cleanup");
});
