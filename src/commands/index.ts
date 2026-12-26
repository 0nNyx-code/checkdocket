import { realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { type DetectedCheck, detectBase, detectChecks } from "../config/detect.js";
import { parseConfig } from "../config/load.js";
import { starterConfig } from "../config/starter.js";
import { LATEST, readReceipt } from "../core/freshness.js";
import { configLocation, readConfigFile } from "../core/verify.js";
import { repositoryRoot } from "../git/inspect.js";
import type { Receipt } from "../receipts/types.js";
import { UsageError } from "../utils/errors.js";
import { writeFileReplacing } from "../utils/fs.js";
import { CONFIG_NAME, DIR_NAME } from "../utils/meta.js";

export interface InitResult {
  path: string;
  base: string;
  checks: DetectedCheck[];
}

export async function init(cwd: string, force: boolean): Promise<InitResult> {
  const root = await repositoryRoot(cwd);
  const path = join(root, CONFIG_NAME);
  const checks = detectChecks(root);
  const base = await detectBase(root);
  const text = starterConfig(basename(root).slice(0, 200), base, checks);
  parseConfig(text, CONFIG_NAME); // never leave behind a file our own parser rejects
  if (force) {
    writeFileReplacing(path, text);
  } else {
    try {
      writeFileSync(path, text, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      throw new UsageError(`${path} already exists; use --force to overwrite it.`);
    }
  }
  return { path, base, checks };
}

/** Validates only; nothing from the file is executed. */
export async function configValidate(cwd: string, configPath?: string): Promise<string> {
  let path: string;
  if (configPath) path = resolve(cwd, configPath);
  else {
    const root = await repositoryRoot(cwd).catch(() => cwd);
    path = configLocation(root, cwd, join(root, CONFIG_NAME));
  }
  parseConfig(readConfigFile(path), path);
  return path;
}

/** Reads and validates a receipt: the latest one, or the file given. */
export async function loadReceipt(cwd: string, input?: string): Promise<Receipt> {
  const path = input ? resolve(cwd, input) : join(await repositoryRoot(realpathSync(cwd)), DIR_NAME, "runs", LATEST);
  return readReceipt(path).receipt;
}
