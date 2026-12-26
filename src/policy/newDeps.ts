import type { Finding } from "../receipts/types.js";
import type { FilePair } from "./testIntegrity.js";

export const isManifest = (path: string) => /(^|\/)(package\.json|requirements[^/]*\.txt)$/.test(path);

function names(path: string, text: string | null): Set<string> {
  if (text === null) return new Set();
  if (path.endsWith(".json")) {
    try {
      const json = JSON.parse(text);
      const keys = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
      return new Set(keys.flatMap((k) => Object.keys(json?.[k] ?? {})));
    } catch {
      return new Set();
    }
  }
  return new Set(text.split("\n").flatMap((l) => /^\s*([A-Za-z0-9][\w.-]*)/.exec(l)?.[1]?.toLowerCase() ?? []));
}

/** Agents can invent package names that attackers then register, so every new name gets a human look. */
export function evaluateNewDeps(pairs: readonly FilePair[]): Finding[] {
  return pairs.flatMap(({ path, before, after }) => {
    const old = names(path, before);
    const added = [...names(path, after)].filter((n) => !old.has(n));
    if (added.length === 0) return [];
    const list = added.slice(0, 8).join(", ") + (added.length > 8 ? ` and ${added.length - 8} more` : "");
    return [
      {
        ruleId: "deps.added",
        severity: "warning" as const,
        message: `New dependency, check it is real: ${list}`,
        path,
      },
    ];
  });
}
