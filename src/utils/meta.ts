import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const TOOL_NAME = "checkdocket";
export const DIR_NAME = ".checkdocket";
export const CONFIG_NAME = ".checkdocket.yml";
export const RUNS_PREFIX = `${DIR_NAME}/runs/`;

// Compiled files live in dist/src/<area>/, three levels below the package root.
const fromPackageRoot = (rel: string) => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));

export const readPackageJson = <T>(rel: string): T => JSON.parse(readFileSync(fromPackageRoot(rel), "utf8")) as T;

export const VERSION = readPackageJson<{ version: string }>("package.json").version;
