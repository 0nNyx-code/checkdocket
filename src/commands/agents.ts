import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { UsageError } from "../utils/errors.js";
import { isInside, writeFileReplacing } from "../utils/fs.js";

/** Both agents read the same "Stop" hook shape from a JSON file in the repository. */
export const AGENTS = {
  claude: { file: ".claude/settings.json", label: "Claude Code", note: "" },
  codex: {
    file: ".codex/hooks.json",
    label: "Codex",
    note: "Codex asks you to review and trust the hook (/hooks) first.",
  },
} as const;
export type Agent = keyof typeof AGENTS;
export const isAgent = (name: string): name is Agent => Object.hasOwn(AGENTS, name);

const COMMAND = "checkdocket hook stop";
type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Adds the hook next to whatever is already configured. Returns false when it was there. */
export function installHook(root: string, agent: Agent): { path: string; added: boolean } {
  const path = join(root, AGENTS[agent].file);
  const refuse = (why: string) =>
    new UsageError(`${AGENTS[agent].file} ${why}; add the hook by hand (docs/agents.md).`);
  let settings: Json = {};
  if (existsSync(path)) {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw refuse("is not plain JSON");
    }
    if (!isObject(data)) throw refuse("is not a JSON object");
    settings = data;
  }
  const hooks = settings.hooks ?? {};
  if (!isObject(hooks)) throw refuse('has an unexpected "hooks" value');
  const stop = hooks.Stop ?? [];
  if (!Array.isArray(stop)) throw refuse('has an unexpected "hooks.Stop" value');
  if (JSON.stringify(stop).includes(COMMAND)) return { path, added: false };

  const next = {
    ...settings,
    hooks: { ...hooks, Stop: [...stop, { hooks: [{ type: "command", command: COMMAND, timeout: 60 }] }] },
  };
  mkdirSync(dirname(path), { recursive: true });
  if (!isInside(root, realpathSync(dirname(path)))) throw refuse("is outside the repository");
  writeFileReplacing(path, `${JSON.stringify(next, null, 2)}\n`);
  return { path, added: true };
}

/** Teaches Claude Code when to use checkdocket. An existing copy is left alone. */
export function installSkill(root: string): string | null {
  const dir = join(root, ".claude/skills/checkdocket");
  if (existsSync(join(dir, "SKILL.md"))) return null;
  mkdirSync(dir, { recursive: true });
  if (!isInside(root, realpathSync(dir))) return null;
  cpSync(fileURLToPath(new URL("../../../skills/checkdocket/SKILL.md", import.meta.url)), join(dir, "SKILL.md"));
  return join(dir, "SKILL.md");
}
