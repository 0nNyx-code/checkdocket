#!/usr/bin/env node
import { parseArgs } from "node:util";
import { configValidate, init, report } from "../commands/index.js";
import { verify } from "../core/verify.js";
import { EXIT_CODES } from "../receipts/verdict.js";
import { UsageError } from "../utils/errors.js";
import { VERSION } from "../utils/meta.js";

const HELP = `checkdocket ${VERSION} - turn a software change into a verification receipt

Usage:
  checkdocket init [--force]
  checkdocket config validate [--config <file>]
  checkdocket verify [--base <ref>] [--execute] [--skip <check-id>]...
                     [--config <file>] [--config-from worktree|base]
  checkdocket report [--input <receipt.json>] [--format markdown|json]

Common: --cwd <dir>, --help, --version

Without --execute, "verify" runs no project commands. With it, the commands in
the config run with your permissions. There is no sandbox.

Exit codes: 0 PASS/success, 1 FAIL, 2 usage or config error, 3 INCOMPLETE,
4 BLOCKED, 5 ERROR.
`;

const COMMAND_FLAGS: Record<string, string[]> = {
  init: ["force"],
  "config validate": ["config"],
  verify: ["base", "execute", "skip", "config", "config-from"],
  report: ["input", "format"],
};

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
  if (!allowed) throw new UsageError(`Unknown command "${command}". See --help.`);
  const stray = Object.keys(values).filter((k) => k !== "cwd" && !allowed.includes(k));
  if (stray.length > 0) throw new UsageError(`"${command}" does not accept --${stray.join(", --")}`);
  const cwd = values.cwd ?? process.cwd();

  if (command === "init") {
    process.stdout.write(`Created ${await init(cwd, values.force ?? false)}\nReview it before using --execute.\n`);
    return 0;
  }
  if (command === "config validate") {
    process.stdout.write(`Valid: ${await configValidate(cwd, values.config)}\n`);
    return 0;
  }
  if (command === "report") {
    const format = values.format ?? "markdown";
    if (format !== "markdown" && format !== "json") throw new UsageError("--format must be markdown or json");
    process.stdout.write(await report(cwd, format, values.input));
    return 0;
  }

  const configFrom = values["config-from"] ?? "worktree";
  if (configFrom !== "worktree" && configFrom !== "base")
    throw new UsageError("--config-from must be worktree or base");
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
  });
  for (const c of receipt.checks) {
    process.stdout.write(
      `${c.status.padEnd(8)} ${c.id}${c.required ? "" : " (optional)"}${c.reason ? ` - ${c.reason}` : ""}\n`,
    );
  }
  for (const f of receipt.findings) {
    process.stdout.write(
      `${f.severity.toUpperCase().padEnd(8)} ${f.ruleId}${f.path ? ` ${JSON.stringify(f.path)}` : ""}\n`,
    );
  }
  process.stdout.write(`Verdict: ${receipt.run.verdict}\nReceipt: ${receiptPath}\n`);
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
