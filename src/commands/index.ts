import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseConfig } from "../config/load.js";
import { STARTER_CONFIG } from "../config/starter.js";
import { configLocation, readConfigFile } from "../core/verify.js";
import { repositoryRoot } from "../git/inspect.js";
import { assertValidReceipt } from "../receipts/validate.js";
import { renderMarkdown } from "../reporters/markdown.js";
import { UsageError } from "../utils/errors.js";
import { writeFileReplacing } from "../utils/fs.js";
import { CONFIG_NAME, DIR_NAME } from "../utils/meta.js";

const MAX_RECEIPT_BYTES = 128 * 1024 * 1024;

export async function init(cwd: string, force: boolean): Promise<string> {
  const path = join(await repositoryRoot(cwd), CONFIG_NAME);
  if (force) {
    writeFileReplacing(path, STARTER_CONFIG);
  } else {
    try {
      writeFileSync(path, STARTER_CONFIG, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      throw new UsageError(`${path} already exists; use --force to overwrite it.`);
    }
  }
  return path;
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

export async function report(cwd: string, format: "markdown" | "json", input?: string): Promise<string> {
  let path: string;
  if (input) path = resolve(cwd, input);
  else path = join(await repositoryRoot(realpathSync(cwd)), DIR_NAME, "runs", "latest.json");
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new UsageError(`Receipt not found: ${path} (looked in ${dirname(path)})`);
  }
  if (statSync(path).size > MAX_RECEIPT_BYTES) throw new UsageError("Receipt file is too large.");
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new UsageError(`Receipt is not valid JSON: ${(error as Error).message}`);
  }
  assertValidReceipt(data);
  return format === "json" ? `${JSON.stringify(data, null, 2)}\n` : renderMarkdown(data);
}
