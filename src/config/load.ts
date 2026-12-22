import { isAbsolute, posix } from "node:path";
import { Ajv, type ErrorObject } from "ajv";
import { parse } from "yaml";
import { UsageError } from "../utils/errors.js";
import { readPackageJson } from "../utils/meta.js";
import type { Config } from "./types.js";

export class ConfigError extends UsageError {
  override name = "ConfigError";
}

const MAX_CONFIG_BYTES = 256 * 1024;

const validate = new Ajv({ allErrors: true, useDefaults: true, strict: true }).compile<Config>(
  readPackageJson<object>("schemas/config.v1.schema.json"),
);

function describe(error: ErrorObject): string {
  const where = error.instancePath.slice(1).replaceAll("/", ".") || "(root)";
  const extra = error.keyword === "additionalProperties" ? ` "${String(error.params.additionalProperty)}"` : "";
  return `${where}: ${error.message ?? "is invalid"}${extra}`;
}

export function parseConfig(text: string, file: string): Config {
  const fail = (details: string[]) => new ConfigError(details.map((d) => `${file}: ${d}`).join("\n"));
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw fail([`file is too large (limit ${MAX_CONFIG_BYTES} bytes)`]);

  let data: unknown;
  try {
    data = parse(text, { maxAliasCount: 20, uniqueKeys: true });
  } catch (error) {
    throw fail([`YAML error: ${(error as Error).message}`]);
  }
  if (!validate(data)) throw fail((validate.errors ?? []).map(describe));

  const problems: string[] = [];
  const seen = new Set<string>();
  data.verification.checks.forEach((check, i) => {
    if (seen.has(check.id)) problems.push(`verification.checks.${i}.id: duplicate check id "${check.id}"`);
    seen.add(check.id);
    const dir = posix.normalize(check.workingDirectory);
    if (isAbsolute(check.workingDirectory) || dir === ".." || dir.startsWith("../")) {
      problems.push(`verification.checks.${i}.workingDirectory: must be a relative path inside the repository`);
    }
  });
  if (problems.length > 0) throw fail(problems);
  return data;
}
