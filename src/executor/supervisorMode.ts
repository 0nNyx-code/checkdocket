import { accessSync, constants, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Path of the compiled supervisor, or null when unavailable/disabled. */
export function supervisorPath(): string | null {
  if (process.platform !== "linux") return null;
  if (process.env.CHECKDOCKET_NO_SUPERVISOR === "1") return null;
  const path = fileURLToPath(new URL("../../supervisor/cd-supervisor", import.meta.url));
  try {
    accessSync(path, constants.X_OK);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

export const CLEANUP_MODES = ["subreaper-supervisor", "process-group-only"] as const;
export type CleanupMode = (typeof CLEANUP_MODES)[number];
