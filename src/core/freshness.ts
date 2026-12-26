import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot, snapshot } from "../git/inspect.js";
import type { Receipt } from "../receipts/types.js";
import { assertValidReceipt } from "../receipts/validate.js";
import { UsageError } from "../utils/errors.js";
import { sha256 } from "../utils/fs.js";
import { DIR_NAME } from "../utils/meta.js";

export const LATEST = "latest.json";
export const STATE = "latest.state.json";
const MAX_RECEIPT_BYTES = 128 * 1024 * 1024;

/**
 * Kept next to the receipt, never inside it: content hashes of small secret
 * files should not travel with something people paste into pull requests.
 */
export interface RunState {
  schemaVersion: 1;
  runId: string;
  receiptSha256: string;
  mergeBase: string;
  contents: Record<string, string>;
}

export interface Freshness {
  /** FRESH: the files are byte-for-byte what the checks ran on. */
  state: "FRESH" | "STALE" | "NONE" | "ALTERED";
  receipt: Receipt | null;
  /** Paths whose content differs from what was checked. */
  changedSince: string[];
  /** HEAD moved, but the content did not (typically: the change was committed). */
  headMoved: boolean;
  detail: string;
}

export function readReceipt(path: string): { receipt: Receipt; text: string } {
  if (!existsSync(path) || !statSync(path).isFile()) throw new UsageError(`Receipt not found: ${path}`);
  if (statSync(path).size > MAX_RECEIPT_BYTES) throw new UsageError("Receipt file is too large.");
  const text = readFileSync(path, "utf8");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`Receipt is not valid JSON: ${(error as Error).message}`);
  }
  assertValidReceipt(data);
  return { receipt: data, text };
}

function readState(path: string): RunState | null {
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as RunState;
    const ok =
      data.schemaVersion === 1 &&
      typeof data.receiptSha256 === "string" &&
      /^[0-9a-f]{40,64}$/.test(data.mergeBase) &&
      typeof data.contents === "object" &&
      data.contents !== null;
    return ok ? data : null;
  } catch {
    return null;
  }
}

/** Does the latest receipt still describe the code on disk? Runs no project command. */
export async function freshness(cwd: string): Promise<Freshness> {
  const root = realpathSync(await repositoryRoot(cwd));
  const runs = join(root, DIR_NAME, "runs");
  const none = (detail: string): Freshness => ({
    state: "NONE",
    receipt: null,
    changedSince: [],
    headMoved: false,
    detail,
  });
  if (!existsSync(join(runs, LATEST))) return none("No receipt yet.");
  const { receipt, text } = readReceipt(join(runs, LATEST));
  const state = readState(join(runs, STATE));
  if (!state) return none("The latest receipt has no usable state file, so it cannot be compared with the code.");
  if (state.receiptSha256 !== sha256(text)) {
    return {
      state: "ALTERED",
      receipt,
      changedSince: [],
      headMoved: false,
      detail: "The receipt file was modified after checkdocket wrote it.",
    };
  }

  let now: Awaited<ReturnType<typeof snapshot>>;
  try {
    now = await snapshot(root, state.mergeBase);
  } catch {
    return {
      state: "STALE",
      receipt,
      changedSince: [],
      headMoved: true,
      detail: "The merge base of the receipt is no longer available.",
    };
  }
  const then = new Map(Object.entries(state.contents));
  const current = new Map(Object.entries(now.contents));
  const changedSince = [...new Set([...then.keys(), ...current.keys()])]
    .filter((p) => then.get(p) !== current.get(p))
    .sort();
  const headMoved = now.headCommit !== receipt.subject.headCommit;
  if (changedSince.length > 0) {
    const files = `${changedSince.length} file${changedSince.length === 1 ? "" : "s"}`;
    return { state: "STALE", receipt, changedSince, headMoved, detail: `${files} changed since the checks ran.` };
  }
  return {
    state: "FRESH",
    receipt,
    changedSince,
    headMoved,
    detail: headMoved ? "HEAD moved, but the files are identical to what was checked." : "The files are unchanged.",
  };
}
