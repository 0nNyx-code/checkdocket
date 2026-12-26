import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** npm and npx are .cmd files on Windows. Run their JavaScript with node, so no shell is needed. */
export function resolveCommand(executable: string, args: readonly string[]): [string, string[]] {
  const name = basename(executable).toLowerCase();
  if (process.platform === "win32" && (name === "npm" || name === "npx")) {
    const cli = join(dirname(process.execPath), "node_modules", "npm", "bin", `${name}-cli.js`);
    if (existsSync(cli)) return [process.execPath, [cli, ...args]];
  }
  return [executable, [...args]];
}
