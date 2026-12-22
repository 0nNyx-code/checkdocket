import { createHash, randomBytes } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Write via a fresh temp file + rename, so an existing symlink at `path` is replaced, not followed. */
export function writeFileReplacing(path: string, content: string, mode = 0o644): void {
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, content, { flag: "wx", mode });
  renameSync(tmp, path);
}
