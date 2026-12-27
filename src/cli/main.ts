#!/usr/bin/env node
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { AGENTS, installHook, installSkill, isAgent } from "../commands/agents.js";
import { stopHook } from "../commands/hook.js";
import { configValidate, init, loadReceipt } from "../commands/index.js";
import { type Freshness, freshness } from "../core/freshness.js";
import { verify } from "../core/verify.js";
import { repositoryRoot } from "../git/inspect.js";
import type { Receipt } from "../receipts/types.js";
import { EXIT_CODES } from "../receipts/verdict.js";
import { renderCard } from "../reporters/card.js";
import { renderHtml } from "../reporters/html.js";
import { renderMarkdown } from "../reporters/markdown.js";
import { renderMini, unpushed } from "../reporters/mini.js";
import { renderPr } from "../reporters/pr.js";
import { UsageError } from "../utils/errors.js";
import { CONFIG_NAME, VERSION } from "../utils/meta.js";
import { detectStyle, safeText } from "../utils/term.js";
import { startProgress } from "./progress.js";

const HELP = `checkdocket ${VERSION} - turn a software change into a verification receipt

Start here:
  checkdocket init                 detect the project and write .checkdocket.yml
  checkdocket verify --execute     run the checks and write a receipt
  checkdocket status               is the last receipt still true for this code?

Usage:
  checkdocket init [--force] [--agent claude|codex]
  checkdocket verify [--execute] [--base <ref>] [--skip <check-id>]...
                     [--config <file>] [--config-from worktree|base]
                     [--format card|mini|plain|json]
  checkdocket status [--format card|mini|plain|json]
  checkdocket report [--input <receipt.json>]
                     [--format markdown|json|card|mini|pr|html]
  checkdocket config validate [--config <file>]
  checkdocket hook stop [--execute] [--always]     (called by a coding agent)

Common: --cwd <dir>, --help, --version

Without --execute, "verify" runs no project commands. With it, the commands in
the config run with your permissions. There is no sandbox.

In a terminal, verify and status draw a card; piped, they print plain lines.
NO_COLOR and FORCE_COLOR are honoured.

Exit codes: 0 PASS/success, 1 FAIL, 2 usage or config error, 3 INCOMPLETE
(status: also stale or missing), 4 BLOCKED, 5 ERROR.
`;

const COMMAND_FLAGS: Record<string, string[]> = {
  init: ["force", "agent"],
  "config validate": ["config"],
  verify: ["base", "execute", "skip", "config", "config-from", "format"],
  status: ["format"],
  report: ["input", "format"],
  "hook stop": ["execute", "always"],
};

const pick = <T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T => {
  if (value === undefined) return fallback;
  if (!(allowed as readonly string[]).includes(value))
    throw new UsageError(`--format must be one of: ${allowed.join(", ")}`);
  return value as T;
};

/** One line per check and finding, stable for scripts. */
function plainLines(receipt: Receipt): string {
  const lines = receipt.checks.map(
    (c) => `${c.status.padEnd(8)} ${c.id}${c.required ? "" : " (optional)"}${c.reason ? ` - ${c.reason}` : ""}`,
  );
  for (const f of receipt.findings) {
    lines.push(`${f.severity.toUpperCase().padEnd(8)} ${f.ruleId}${f.path ? ` ${JSON.stringify(f.path)}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  let text = "";
  for await (const chunk of process.stdin) text += String(chunk);
  return text;
}

async function main(argv: string[]): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  const parse = () =>
    parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        cwd: { type: "string" },
        base: { type: "string" },
        config: { type: "string" },
        "config-from": { type: "string" },
        execute: { type: "boolean" },
        skip: { type: "string", multiple: true },
        input: { type: "string" },
        format: { type: "string" },
        force: { type: "boolean" },
        agent: { type: "string" },
        always: { type: "boolean" },
        help: { type: "boolean" },
        version: { type: "boolean" },
      },
    });
  try {
    parsed = parse();
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return values.help ? 0 : EXIT_CODES.USAGE;
  }

  const command = positionals.join(" ");
  const allowed = COMMAND_FLAGS[command];
  if (!allowed) {
    throw new UsageError(
      `Unknown command "${command}". Commands: ${Object.keys(COMMAND_FLAGS).join(", ")}. See --help.`,
    );
  }
  const stray = Object.keys(values).filter((k) => k !== "cwd" && !allowed.includes(k));
  if (stray.length > 0) throw new UsageError(`"${command}" does not accept --${stray.join(", --")}`);
  const cwd = values.cwd ?? process.cwd();

  const human = process.stdout.isTTY ? "card" : "plain";
  const style = detectStyle(process.stdout.isTTY === true);

  const columns = process.stdout.columns ?? 80;
  // The full card needs 72 columns; phones get the stamp view.
  const draw = (r: Receipt, format: string, fresh?: Freshness) => {
    const ahead = unpushed(cwd);
    return format === "mini" || columns < 74
      ? renderMini(r, style, columns, fresh, ahead)
      : renderCard(r, style, fresh, ahead);
  };

  if (command === "init") {
    const { agent } = values;
    if (agent !== undefined && !isAgent(agent)) {
      throw new UsageError(`--agent must be one of: ${Object.keys(AGENTS).join(", ")}`);
    }
    // Adding an agent to a project that is already set up must not need --force.
    const root = await repositoryRoot(cwd);
    if (!agent || values.force || !existsSync(join(root, CONFIG_NAME))) {
      const { path, base, checks } = await init(cwd, values.force ?? false);
      process.stdout.write(`Created ${relative(cwd, path) || CONFIG_NAME}\n`);
      for (const c of checks) {
        process.stdout.write(`  ${c.id}: ${[c.executable, ...c.args].join(" ")}   (from ${c.from})\n`);
      }
      if (checks.length === 0) process.stdout.write("  No test command was detected. Edit the placeholder check.\n");
      process.stdout.write(`  compared with: ${base}\nReview it before using --execute.\n`);
    }
    if (agent) {
      const { path, added } = installHook(root, agent);
      const { label, note } = AGENTS[agent];
      process.stdout.write(
        `${added ? "Added the" : "Already there:"} ${label} stop hook in ${path}\n${note ? `${note}\n` : ""}`,
      );
    }
    const skill = agent === "claude" ? installSkill(root) : null;
    if (skill) process.stdout.write(`Added the skill in ${skill}\n`);
    process.stdout.write("Next: checkdocket verify --execute\n");
    return 0;
  }
  if (command === "hook stop") {
    try {
      const text = await readStdin();
      const output = await stopHook(text.trim() ? JSON.parse(text) : {}, {
        cwd,
        execute: values.execute ?? false,
        always: values.always ?? false,
      });
      process.stdout.write(`${JSON.stringify(output)}\n`);
    } catch (error) {
      // Never trap a session because of our own problem.
      process.stderr.write(`checkdocket hook: ${(error as Error).message}\n`);
      process.stdout.write("{}\n");
    }
    return 0;
  }
  if (command === "status") {
    const format = pick(values.format, ["card", "mini", "plain", "json"], human);
    const now = await freshness(cwd);
    const verdict = now.receipt?.run.verdict ?? null;
    if (format === "json") {
      const { state, detail, changedSince, headMoved } = now;
      const runId = now.receipt?.run.id ?? null;
      process.stdout.write(`${JSON.stringify({ state, verdict, runId, detail, changedSince, headMoved }, null, 2)}\n`);
    } else if (format !== "plain" && now.receipt) process.stdout.write(draw(now.receipt, format, now));
    else {
      process.stdout.write(`${now.state}${verdict ? ` ${verdict}` : ""} - ${now.detail}\n`);
      for (const path of now.changedSince) process.stdout.write(`  ${safeText(path)}\n`);
      if (now.state !== "FRESH") process.stdout.write("Next: checkdocket verify --execute\n");
    }
    if (now.state === "ALTERED") return EXIT_CODES.ERROR;
    return now.state === "FRESH" && verdict ? EXIT_CODES[verdict] : EXIT_CODES.INCOMPLETE;
  }
  if (command === "config validate") {
    process.stdout.write(`Valid: ${await configValidate(cwd, values.config)}\n`);
    return 0;
  }
  if (command === "report") {
    const format = pick(values.format, ["markdown", "json", "card", "mini", "pr", "html"], "markdown");
    const receipt = await loadReceipt(cwd, values.input);
    const render = {
      markdown: () => renderMarkdown(receipt),
      json: () => `${JSON.stringify(receipt, null, 2)}\n`,
      card: () => draw(receipt, "card"),
      mini: () => draw(receipt, "mini"),
      pr: () => renderPr(receipt),
      html: () => renderHtml(receipt),
    };
    process.stdout.write(render[format]());
    return 0;
  }

  const configFrom = values["config-from"] ?? "worktree";
  if (configFrom !== "worktree" && configFrom !== "base")
    throw new UsageError("--config-from must be worktree or base");
  const format = pick(values.format, ["card", "mini", "plain", "json"], human);
  const progress = startProgress((format === "card" || format === "mini") && process.stderr.isTTY === true);
  const abort = new AbortController();
  let interruptedBy: string | null = null;
  const onSignal = (signal: NodeJS.Signals) => {
    interruptedBy ??= signal; // first initiating signal wins; later ones are redundant
    abort.abort();
  };
  // SIGINT/SIGTERM/SIGHUP/SIGQUIT: graceful stop — the running check is
  // terminated, a receipt is written (run.interrupted names the signal) and we
  // exit 3 (INCOMPLETE). SIGKILL cannot be caught; if the verifier dies that
  // way the supervisor backstop still enforces the check time limit (see
  // docs/trust-boundary.md). No guarantee is made for signals beyond these.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const) process.on(signal, onSignal);

  const { receipt, receiptPath } = await verify({
    cwd,
    base: values.base,
    configPath: values.config,
    configFrom,
    execute: values.execute ?? false,
    skip: values.skip ?? [],
    signal: abort.signal,
    // Getter, not a snapshot: the signal arrives after verify() is called.
    get interruptedBy() {
      return interruptedBy;
    },
    onCheckStart: (check, index, total) => {
      if (values.execute) progress.show(`${check.id} (${index + 1} of ${total})`);
    },
    onPlan: (config) => {
      const list = config.verification.checks
        .map((c) => `  - ${c.id}: ${JSON.stringify([c.executable, ...c.args])}`)
        .join("\n");
      process.stderr.write(
        values.execute
          ? `Executing these configured commands. They can run arbitrary code as your user:\n${list}\n`
          : `Not executing (add --execute). Configured commands:\n${list}\n`,
      );
    },
  }).finally(() => progress.stop());
  if (format === "json") process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  else if (format !== "plain") {
    process.stdout.write(draw(receipt, format));
    process.stdout.write(`  file  ${relative(process.cwd(), receiptPath)}\n`);
  } else process.stdout.write(`${plainLines(receipt)}Verdict: ${receipt.run.verdict}\nReceipt: ${receiptPath}\n`);
  return EXIT_CODES[receipt.run.verdict];
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const usage = error instanceof UsageError;
    process.stderr.write(`${usage ? "Error" : "Internal error"}: ${(error as Error).message}\n`);
    process.exitCode = usage ? EXIT_CODES.USAGE : EXIT_CODES.ERROR;
  },
);
