import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { runChecks, type ScheduleOptions } from "../checks/schedule.js";
import { parseConfig } from "../config/load.js";
import type { Config } from "../config/types.js";
import { resolveCleanup } from "../executor/supervisorMode.js";
import {
  fileAtCommit,
  localExcludeActive,
  repositoryIdentity,
  repositoryRoot,
  resolveRange,
  snapshot,
} from "../git/inspect.js";
import { evaluatePolicy } from "../policy/evaluate.js";
import { evaluateNewDeps, isManifest } from "../policy/newDeps.js";
import { evaluateTestIntegrity, type FilePair, isRunnerFile, isTestFile } from "../policy/testIntegrity.js";
import type { ChangedFile, Finding, Receipt } from "../receipts/types.js";
import { assertValidReceipt } from "../receipts/validate.js";
import { computeVerdict } from "../receipts/verdict.js";
import { renderMarkdown } from "../reporters/markdown.js";
import { UsageError } from "../utils/errors.js";
import { isInside, sha256, writeFileReplacing } from "../utils/fs.js";
import { CONFIG_NAME, DIR_NAME, TOOL_NAME, VERSION } from "../utils/meta.js";
import { redact } from "../utils/redact.js";
import { LATEST, type RunState, STATE } from "./freshness.js";

export interface VerifyOptions {
  cwd: string;
  base?: string;
  configPath?: string;
  configFrom: "worktree" | "base";
  execute: boolean;
  skip: string[];
  signal?: AbortSignal;
  /** The signal that triggered the abort, if any (R3-1 attribution). Read
   *  lazily when the finding is produced, so callers may pass a getter. */
  interruptedBy?: string | null;
  /** Called once, before anything runs. */
  onPlan?: (config: Config) => void;
  onCheckStart?: ScheduleOptions["onCheckStart"];
}

const LIMITATIONS = [
  "A verdict covers only the listed checks and policy rules. It does not show the change is correct, secure or safe to merge.",
  "Checks run directly on this machine with the current user's permissions; there is no sandbox.",
  "Git-ignored files and submodule contents are not part of the diff hash, though checks may read them.",
  "A file changed and restored while the checks ran is not detected.",
  "Secret redaction is pattern-based and can miss secrets.",
  "This receipt is not signed; anyone who can edit the file can alter it.",
];

export function configLocation(root: string, cwd: string, configPath?: string): string {
  const path = configPath ? resolve(cwd, configPath) : join(root, CONFIG_NAME);
  if (!isInside(root, path)) throw new UsageError("The config file must be inside the repository.");
  return path;
}

export function readConfigFile(path: string): string {
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new UsageError(`Config file not found: ${path} (run "checkdocket init")`);
  }
  if (statSync(path).size > 256 * 1024) throw new UsageError(`${path}: file is too large`);
  return readFileSync(path, "utf8");
}

/** Creates the runs directory and refuses one that a symlink redirects out of the repository. */
function prepareRunsDirectory(root: string): string {
  const runs = join(root, DIR_NAME, "runs");
  for (const dir of [dirname(runs), runs]) {
    if (!existsSync(dir)) mkdirSync(dir);
    if (!isInside(root, realpathSync(dir)))
      throw new UsageError(`${dir} points outside the repository; refusing to write.`);
  }
  writeFileReplacing(join(runs, ".gitignore"), "*\n");
  // A stale "latest" must never be mistaken for the result of this run.
  for (const name of [LATEST, STATE, "latest.md"]) rmSync(join(runs, name), { force: true });
  return runs;
}

const MAX_SCANNED_BYTES = 1024 * 1024;

/** Both versions of the changed files that hold tests or decide how they run. */
async function filePairs(
  root: string,
  mergeBase: string,
  changed: readonly ChangedFile[],
  wanted: (path: string) => boolean,
): Promise<FilePair[]> {
  const pairs: FilePair[] = [];
  for (const { path, status } of changed) {
    if (!wanted(path)) continue;
    const before = await fileAtCommit(root, mergeBase, path);
    let after: string | null = null;
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (stat) {
      // Too large, or a symlink that may leave the repository: not judged.
      if (!stat.isFile() || stat.size > MAX_SCANNED_BYTES) continue;
      after = readFileSync(join(root, path), "utf8");
    }
    pairs.push({ path, status, before, after });
  }
  return pairs;
}

export async function verify(options: VerifyOptions): Promise<{ receipt: Receipt; receiptPath: string }> {
  const started = new Date();
  const root = realpathSync(await repositoryRoot(options.cwd));
  const runs = prepareRunsDirectory(root);
  const configPath = configLocation(root, realpathSync(options.cwd), options.configPath);
  const configRel = relative(root, configPath).split("\\").join("/");

  // The base ref may itself come from the config, so read the working-tree copy first when needed.
  let worktreeText: string | null = existsSync(configPath) ? readConfigFile(configPath) : null;
  let baseRef = options.base;
  if (!baseRef) {
    if (options.configFrom === "base") throw new UsageError("--config-from base requires an explicit --base.");
    worktreeText ??= readConfigFile(configPath);
    baseRef = parseConfig(worktreeText, configRel).verification.defaultBase;
  }
  const range = await resolveRange(root, baseRef);
  const baseText = await fileAtCommit(root, range.mergeBase, configRel);

  let text: string;
  if (options.configFrom === "base") {
    if (baseText === null) throw new UsageError(`${configRel} does not exist at the merge base ${range.mergeBase}.`);
    text = baseText;
  } else {
    text = worktreeText ?? readConfigFile(configPath);
  }
  const config = parseConfig(text, options.configFrom === "base" ? `${configRel}@base` : configRel);
  const unknown = options.skip.filter((id) => !config.verification.checks.some((c) => c.id === id));
  if (unknown.length > 0) throw new UsageError(`--skip names unknown check id(s): ${unknown.join(", ")}`);

  const before = await snapshot(root, range.mergeBase);
  const findings: Finding[] = evaluatePolicy(
    config.changePolicy,
    before.changedFiles.filter((f) => f.status !== "deleted").map((f) => f.path),
  );
  const { onTestWeakening } = config.changePolicy;
  if (onTestWeakening !== "off") {
    const pairs = await filePairs(root, range.mergeBase, before.changedFiles, (p) => isTestFile(p) || isRunnerFile(p));
    findings.push(...evaluateTestIntegrity(pairs, onTestWeakening === "fail" ? "fail" : "warning"));
  }
  findings.push(...evaluateNewDeps(await filePairs(root, range.mergeBase, before.changedFiles, isManifest)));
  if (baseText !== worktreeText) {
    findings.push({
      ruleId: "policy.config-changed",
      severity: "warning",
      message:
        options.configFrom === "base"
          ? "This change edits the configuration; the merge-base version was used instead."
          : "The configuration differs from the merge base: this change defines its own checks. Review it, or use --config-from base.",
      path: configRel,
    });
  }
  if (await localExcludeActive(root)) {
    findings.push({
      ruleId: "subject.local-exclude",
      severity: "warning",
      message:
        "A local .git/info/exclude file has rules; untracked files it excludes are not part of the verified change.",
    });
  }
  if (before.hiddenPaths.length > 0) {
    findings.push({
      ruleId: "subject.hidden-paths",
      severity: "incomplete",
      message: `${before.hiddenPaths.length} tracked file(s) are marked assume-unchanged or skip-worktree; edits to them are invisible.`,
      path: before.hiddenPaths[0],
    });
  }

  options.onPlan?.(config);
  const checks = await runChecks({
    root,
    config,
    execute: options.execute,
    skip: new Set(options.skip),
    signal: options.signal,
    onCheckStart: options.onCheckStart,
  });

  if (options.execute) {
    try {
      const after = await snapshot(root, range.mergeBase);
      if (after.diffSha256 !== before.diffSha256 || after.headCommit !== before.headCommit) {
        const seen = new Set(before.changedFiles.map((f) => f.path));
        findings.push({
          ruleId: "subject.changed-during-run",
          severity: "incomplete",
          message:
            "The repository changed while checks ran, so results may not describe the recorded diff. Ignore generated files in .gitignore and re-run.",
          path: after.changedFiles.find((f) => !seen.has(f.path))?.path,
        });
      }
    } catch (error) {
      findings.push({
        ruleId: "subject.recheck-failed",
        severity: "error",
        message: `Could not re-inspect the repository after the checks: ${(error as Error).message.split("\n")[0]}`,
      });
    }
  }
  for (const c of checks) findings.push(...c.findings);
  if (options.signal?.aborted) {
    const by = options.interruptedBy;
    findings.push({
      ruleId: "run.interrupted",
      severity: "incomplete",
      message: by ? `The run was interrupted by ${by}.` : "The run was interrupted.",
    });
  }

  const cleanup = resolveCleanup();
  const limitations = [...LIMITATIONS];
  if (process.platform === "linux" && cleanup.mode === "process-group-only") {
    limitations.push(
      `Process cleanup: process-group only (${cleanup.reason ?? "subreaper supervisor unavailable"}). Detached descendants that outlive a check may survive.`,
    );
  }
  if (before.changedFiles.length === 0)
    limitations.push("No changes were found between the merge base and the working tree.");
  if (!options.execute) limitations.push("No project commands were executed (--execute was not given).");

  const results = checks.map((c) => c.result);
  const id = `${started.toISOString().replace(/[-:.]/g, "")}-${randomUUID().slice(0, 8)}`;
  for (const { result, logs } of checks) {
    for (const log of logs) {
      const name = `${id}.${result.id}.${log.stream}.log`;
      writeFileSync(join(runs, name), log.text, { flag: "wx", mode: 0o600 });
      result.logFiles.push(`${DIR_NAME}/runs/${name}`);
    }
  }

  const receipt: Receipt = {
    schemaVersion: 1,
    tool: { name: TOOL_NAME, version: VERSION },
    run: {
      id,
      startedAt: started.toISOString(),
      durationMs: Date.now() - started.getTime(),
      executionRequested: options.execute,
      verdict: computeVerdict(results, findings),
    },
    subject: {
      repository: await repositoryIdentity(root),
      ...range,
      headCommit: before.headCommit,
      dirty: before.dirty,
      diffSha256: before.diffSha256,
      changedFiles: before.changedFiles.map((f) => ({ ...f, path: redact(f.path) })),
    },
    policy: { path: redact(configRel), source: options.configFrom, sha256: sha256(text) },
    runner: {
      os: `${platform()} ${release()}`,
      architecture: arch(),
      runtimeVersion: `node ${process.version}`,
      processCleanup: cleanup.mode,
    },
    checks: results,
    findings: findings.map((f) =>
      f.path === undefined
        ? { ruleId: f.ruleId, severity: f.severity, message: f.message }
        : { ...f, path: redact(f.path) },
    ),
    limitations,
  };
  assertValidReceipt(receipt);

  const json = `${JSON.stringify(receipt, null, 2)}\n`;
  const receiptPath = join(runs, `${id}.json`);
  writeFileSync(receiptPath, json, { flag: "wx" });
  writeFileReplacing(join(runs, LATEST), json);
  const state: RunState = {
    schemaVersion: 1,
    runId: id,
    receiptSha256: sha256(json),
    mergeBase: range.mergeBase,
    contents: before.contents,
  };
  writeFileReplacing(join(runs, STATE), `${JSON.stringify(state)}\n`, 0o600);
  writeFileReplacing(join(runs, "latest.md"), renderMarkdown(receipt));
  return { receipt, receiptPath };
}
