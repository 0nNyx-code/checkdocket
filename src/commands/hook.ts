import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseConfig } from "../config/load.js";
import { type Freshness, freshness } from "../core/freshness.js";
import { readConfigFile, verify } from "../core/verify.js";
import { repositoryRoot, resolveRange, snapshot } from "../git/inspect.js";
import { summarizeTests } from "../receipts/summary.js";
import { CONFIG_NAME } from "../utils/meta.js";
import { safeText } from "../utils/term.js";

/**
 * The end-of-turn hook of a coding agent. It asks one question: the agent is
 * about to finish, so is there a passing receipt for the code as it is now?
 *
 * It must never be the thing that breaks a session: it sends the agent back at
 * most once per turn, and anything unexpected lets the turn end.
 */
export interface HookOptions {
  cwd: string;
  /** Run the configured checks when no fresh receipt exists. */
  execute: boolean;
  /** Judge every turn that changed code, not only those that claim to be done. */
  always: boolean;
  signal?: AbortSignal;
}

export interface HookOutput {
  decision?: "block";
  reason?: string;
  systemMessage?: string;
}

/** Deliberately broad: a wrong match costs one extra turn, and only when code changed without a receipt. */
const CLAIM =
  /\b(?:done|completed?|finished|implemented|fixed|resolved|ready (?:for review|to (?:merge|ship)))\b|\b(?:tests?|checks?|builds?|lint|suite|everything)\b[^.!?\n]{0,60}\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?|clean|works?)\b|\b(?:selesai|beres|berhasil|lolos|lulus|sudah (?:diperbaiki|jalan))\b/i;

export const claimsCompletion = (message: string) => CLAIM.test(message);

const list = (paths: string[]) =>
  `${paths
    .slice(0, 3)
    .map((p) => JSON.stringify(safeText(p)))
    .join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}`;

function explain(now: Freshness): string {
  const { receipt, state } = now;
  if (!receipt || state === "NONE") return "no checkdocket receipt exists for this change";
  if (state === "ALTERED") return "the latest receipt was edited after it was written";
  if (state === "STALE") {
    return `the last receipt (${receipt.run.verdict}) is stale: ${now.changedSince.length > 0 ? `${list(now.changedSince)} changed after the checks ran` : now.detail}`;
  }
  const problems = [
    ...receipt.checks.filter((c) => c.required && c.status !== "PASS").map((c) => `${c.id}: ${c.reason ?? c.status}`),
    ...receipt.findings
      .filter((f) => f.severity !== "warning" && f.severity !== "info")
      .map((f) => `${f.ruleId}: ${f.message}`),
  ];
  return `the receipt for the current code is ${receipt.run.verdict} (${safeText(problems.slice(0, 5).join("; "))})`;
}

export async function stopHook(input: unknown, options: HookOptions): Promise<HookOutput> {
  const payload = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (payload.stop_hook_active === true) return {};
  // The turn is only paused while background work is still going.
  if (Array.isArray(payload.background_tasks) && payload.background_tasks.length > 0) return {};
  const message = typeof payload.last_assistant_message === "string" ? payload.last_assistant_message : null;
  if (!options.always && message !== null && !claimsCompletion(message)) return {};

  const cwd = typeof payload.cwd === "string" && existsSync(payload.cwd) ? payload.cwd : options.cwd;
  const root = realpathSync(await repositoryRoot(cwd));
  const configPath = join(root, CONFIG_NAME);
  if (!existsSync(configPath)) return {};
  const config = parseConfig(readConfigFile(configPath), CONFIG_NAME);
  const range = await resolveRange(root, config.verification.defaultBase);
  if ((await snapshot(root, range.mergeBase)).changedFiles.length === 0) return {};

  let now = await freshness(root);
  if (options.execute && now.state !== "FRESH") {
    await verify({ cwd: root, configFrom: "worktree", execute: true, skip: [], signal: options.signal });
    now = await freshness(root);
  }
  if (now.state === "FRESH" && now.receipt?.run.verdict === "PASS") {
    // Codex shows systemMessage as a warning, so the good news is for the others.
    if ("turn_id" in payload) return {};
    const { checks } = now.receipt;
    const tests = summarizeTests(checks);
    const ran = checks.filter((c) => c.status === "PASS").length;
    return {
      systemMessage: `checkdocket: PASS for the current code (${ran} of ${checks.length} checks${tests ? `, ${tests}` : ""})`,
    };
  }
  return {
    decision: "block",
    reason: `checkdocket: you are finishing, but ${explain(now)}. Run \`checkdocket verify --execute\`, fix what fails, and quote the verdict. Do not skip, delete or weaken tests to get there. If it cannot pass or cannot run here, tell the user exactly what is unverified instead of saying it is done.`,
  };
}
