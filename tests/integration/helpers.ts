import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import type { Receipt } from "../../src/receipts/types.js";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = join(ROOT, "dist/src/cli/main.js");
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "cd-test-"));
  made.push(dir);
  return dir;
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@invalid", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  });

export function write(repo: string, path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

export function commit(repo: string, message = "change"): void {
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", message, "--allow-empty");
}

export interface CheckSpec {
  id: string;
  /** JavaScript run by `node -e`. */
  js?: string;
  [key: string]: unknown;
}

export function configWith(checks: CheckSpec[], extra: Record<string, unknown> = {}): string {
  const { changePolicy, ...verification } = extra;
  return JSON.stringify({
    schemaVersion: 1,
    project: { name: "t" },
    verification: {
      ...verification,
      checks: checks.map(({ js, ...c }) => ({
        name: c.id,
        executable: process.execPath,
        args: ["-e", js ?? ""],
        ...c,
      })),
    },
    ...(changePolicy ? { changePolicy } : {}),
  });
}

/** A repo whose origin/main is the first commit. JSON is valid YAML, so configs are written as JSON. */
export function makeRepo(config?: string, fixture?: string): string {
  const repo = tempDir();
  git(repo, "init", "-q", "-b", "main");
  if (fixture) cpSync(join(ROOT, "examples", fixture), repo, { recursive: true });
  else write(repo, "README.md", "fixture\n");
  if (config) write(repo, ".checkdocket.yml", config);
  commit(repo, "base");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  return repo;
}

export function cli(cwd: string, args: string[], env: Record<string, string> = {}) {
  const run = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 60_000,
  });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

export const latest = (repo: string): Receipt =>
  JSON.parse(readFileSync(join(repo, ".checkdocket/runs/latest.json"), "utf8")) as Receipt;
