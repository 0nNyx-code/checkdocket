import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { ChangedFile } from "../receipts/types.js";
import { UsageError } from "../utils/errors.js";
import { sha256 } from "../utils/fs.js";
import { RUNS_PREFIX } from "../utils/meta.js";
import { redact } from "../utils/redact.js";

const run = promisify(execFile);
const MAX_CHANGED_FILES = 10_000;

/** Runs git with repository-config hooks that could execute programs switched off where possible. */
export async function git(cwd: string, args: string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith("GIT_")) env[key] = value;
  env.GIT_OPTIONAL_LOCKS = "0";
  env.LC_ALL = "C";
  const { stdout } = await run("git", ["-c", "core.fsmonitor=false", "-c", "core.quotepath=false", ...args], {
    cwd,
    env,
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

const tryGit = (cwd: string, args: string[]) =>
  git(cwd, args).then(
    (s) => s.trim(),
    () => null,
  );

export async function repositoryRoot(cwd: string): Promise<string> {
  const root = await tryGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) throw new UsageError(`Not inside a Git working tree: ${cwd}`);
  return root;
}

export interface Range {
  baseRef: string;
  baseCommit: string;
  mergeBase: string;
}

const resolveCommit = (root: string, ref: string) =>
  tryGit(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]);

export async function resolveRange(root: string, baseRef: string): Promise<Range> {
  const baseCommit = await resolveCommit(root, baseRef);
  if (!baseCommit) {
    throw new UsageError(
      `Base ref "${baseRef}" does not resolve to a commit. Fetch it first, or pass another one with --base.`,
    );
  }
  if (!(await resolveCommit(root, "HEAD"))) throw new UsageError("Repository has no commits yet (HEAD is unborn).");
  const mergeBase = await tryGit(root, ["merge-base", baseCommit, "HEAD"]);
  if (!mergeBase) {
    throw new UsageError(`No common ancestor between "${baseRef}" and HEAD (shallow clone? fetch more history).`);
  }
  return { baseRef, baseCommit, mergeBase };
}

export interface Snapshot {
  headCommit: string;
  dirty: boolean;
  diffSha256: string;
  changedFiles: ChangedFile[];
  hiddenPaths: string[];
  /** Working-tree content of every changed path, by hash. Content only: committing does not alter it. */
  contents: Record<string, string>;
}

type Side = Map<string, { status: string; object: string }>;

async function rawDiff(root: string, revisions: string[]): Promise<Side> {
  const out = await git(root, [
    "diff",
    "--raw",
    "-z",
    "--no-renames",
    "--no-abbrev",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=none",
    ...revisions,
    "--",
  ]);
  const fields = out.split("\0");
  const side: Side = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode, , object, status] = (fields[i] ?? "").split(" ");
    side.set(fields[i + 1] ?? "", { status: status ?? "M", object: `${mode}:${object}` });
  }
  return side;
}

async function worktreeState(path: string): Promise<string> {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch {
    return "absent";
  }
  if (stat.isSymbolicLink()) return `symlink:${sha256(readlinkSync(path))}`;
  if (!stat.isFile()) return stat.isDirectory() ? "directory" : "special";
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return `${stat.mode & 0o111 ? "exec" : "file"}:${hash.digest("hex")}`;
}

const nulList = (text: string) => text.split("\0").filter(Boolean);

/**
 * Describes everything that differs from the merge base: commits, index,
 * working tree and untracked (non-ignored) files. Ignored files are not covered.
 */
export async function snapshot(root: string, mergeBase: string): Promise<Snapshot> {
  const headCommit = (await git(root, ["rev-parse", "HEAD"])).trim();
  const [committed, staged, working, untrackedOut, flags] = await Promise.all([
    rawDiff(root, [mergeBase, headCommit]),
    rawDiff(root, ["--cached", mergeBase]),
    rawDiff(root, [mergeBase]),
    git(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
    git(root, ["ls-files", "-z", "-v"]),
  ]);
  const untracked = new Set(nulList(untrackedOut).filter((p) => !p.startsWith(RUNS_PREFIX)));
  const paths = [...new Set([...committed.keys(), ...staged.keys(), ...working.keys(), ...untracked])].sort();
  if (paths.length > MAX_CHANGED_FILES) {
    throw new UsageError(`Change is too large: ${paths.length} files (limit ${MAX_CHANGED_FILES}).`);
  }

  const changedFiles: ChangedFile[] = [];
  const manifest: unknown[] = [];
  const contents: Record<string, string> = Object.create(null);
  for (const path of paths) {
    const state = await worktreeState(join(root, path));
    const code = working.get(path)?.status;
    let status: ChangedFile["status"];
    if (untracked.has(path)) status = "added";
    else if (!code) status = "reverted-in-worktree";
    else status = code === "A" ? "added" : code === "D" ? "deleted" : "modified";
    changedFiles.push({ path, status });
    contents[path] = state;
    manifest.push([path, committed.get(path)?.object ?? null, staged.get(path)?.object ?? null, state]);
  }

  // "git status" is avoided: the three diffs above already answer the question.
  const [unstaged, indexVsHead] = await Promise.all([rawDiff(root, []), rawDiff(root, ["--cached", headCommit])]);
  return {
    headCommit,
    dirty: unstaged.size > 0 || indexVsHead.size > 0 || untracked.size > 0,
    diffSha256: sha256(JSON.stringify({ mergeBase, manifest })),
    changedFiles,
    contents,
    // Lower-case tag = assume-unchanged, "S" = skip-worktree: git will not report edits to these.
    hiddenPaths: nulList(flags)
      .filter((e) => /^[a-zS] /.test(e))
      .map((e) => e.slice(2)),
  };
}

export async function fileAtCommit(root: string, commit: string, path: string): Promise<string | null> {
  return git(root, ["cat-file", "blob", `${commit}:${path}`]).catch(() => null);
}

/** True when a local exclude file exists with at least one active rule. */
export async function localExcludeActive(root: string): Promise<boolean> {
  const path = (await tryGit(root, ["rev-parse", "--git-path", "info/exclude"])) ?? null;
  if (!path) return false;
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .some((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  } catch {
    return false;
  }
}

export async function repositoryIdentity(root: string): Promise<string> {
  const url = await tryGit(root, ["config", "--get", "remote.origin.url"]);
  if (!url || url.startsWith("/") || url.startsWith(".") || url.startsWith("file:")) return basename(root);
  return redact(url.replace(/^([a-z+]+:\/\/)[^/@]*@/i, "$1"));
}
