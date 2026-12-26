import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../git/inspect.js";

export interface DetectedCheck {
  id: string;
  name: string;
  executable: string;
  args: string[];
  passEnv?: string[];
  /** Where the suggestion came from, shown to the user. */
  from: string;
}

const readText = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

function nodeChecks(root: string): DetectedCheck[] {
  const text = readText(join(root, "package.json"));
  if (text === null) return [];
  let scripts: Record<string, unknown> = {};
  try {
    scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
  } catch {
    return [];
  }
  const has = (file: string) => existsSync(join(root, file));
  const pm = has("pnpm-lock.yaml")
    ? "pnpm"
    : has("yarn.lock")
      ? "yarn"
      : has("bun.lock") || has("bun.lockb")
        ? "bun"
        : "npm";
  const out: DetectedCheck[] = [];
  const add = (id: string, name: string, candidates: string[]) => {
    const script = candidates.find((s) => typeof scripts[s] === "string");
    // npm init writes a "test" script that only prints an error.
    if (!script || String(scripts[script]).includes("no test specified")) return;
    out.push({
      id,
      name,
      executable: pm,
      args: ["run", script],
      ...(pm === "npm" ? {} : { passEnv: ["HOME"] }),
      from: `package.json "${script}"`,
    });
  };
  add("unit-tests", "Unit tests", ["test", "test:unit"]);
  add("typecheck", "Typecheck", ["typecheck", "type-check", "check-types", "tsc"]);
  add("lint", "Lint", ["lint"]);
  return out;
}

function pythonChecks(root: string): DetectedCheck[] {
  const has = (file: string) => existsSync(join(root, file));
  const files = ["pyproject.toml", "setup.cfg", "tox.ini", "requirements.txt", "requirements-dev.txt"];
  const mentions = files.some((f) => /\bpytest\b/.test(readText(join(root, f)) ?? ""));
  const testFiles = ["tests", "test", "."].some((dir) => {
    try {
      return readdirSync(join(root, dir)).some((f) => /^test_.*\.py$|_test\.py$/.test(f));
    } catch {
      return false;
    }
  });
  const pytest = mentions || has("pytest.ini") || has("conftest.py") || has("tests/conftest.py");
  if (!pytest && !testFiles) return [];
  const base = { id: "unit-tests", name: "Unit tests" };
  const args = pytest ? ["-m", "pytest"] : ["-m", "unittest", "discover"];
  const from = pytest ? "pytest" : "unittest-style test files";
  if (has("uv.lock"))
    return [
      { ...base, executable: "uv", args: ["run", "python", ...args], passEnv: ["HOME"], from: `${from}, uv.lock` },
    ];
  if (has("poetry.lock")) {
    return [
      {
        ...base,
        executable: "poetry",
        args: ["run", "python", ...args],
        passEnv: ["HOME"],
        from: `${from}, poetry.lock`,
      },
    ];
  }
  // A virtualenv inside the repository is a symlink to a system Python, which a
  // relative executable may not be; naming the shell keeps that explicit.
  const venv = [".venv", "venv"].find((d) => has(`${d}/bin/python`));
  if (venv) {
    return [
      {
        ...base,
        executable: "sh",
        args: ["-c", `exec ${venv}/bin/python ${args.join(" ")}`],
        from: `${from}, ${venv}`,
      },
    ];
  }
  return [{ ...base, executable: "python3", args, from }];
}

/** Looks at files in the repository root only. Nothing is executed. */
export function detectChecks(root: string): DetectedCheck[] {
  const has = (file: string) => existsSync(join(root, file));
  const found = [...nodeChecks(root), ...pythonChecks(root)];
  if (has("go.mod")) {
    const passEnv = ["HOME", "GOPATH"];
    found.push(
      { id: "unit-tests", name: "Go tests", executable: "go", args: ["test", "./..."], passEnv, from: "go.mod" },
      { id: "vet", name: "Go vet", executable: "go", args: ["vet", "./..."], passEnv, from: "go.mod" },
    );
  }
  if (has("Cargo.toml")) {
    const passEnv = ["HOME", "CARGO_HOME", "RUSTUP_HOME"];
    found.push({
      id: "unit-tests",
      name: "Cargo tests",
      executable: "cargo",
      args: ["test"],
      passEnv,
      from: "Cargo.toml",
    });
  }
  if (found.length === 0) {
    const makefile = readText(join(root, "Makefile")) ?? "";
    if (/^test:/m.test(makefile)) {
      found.push({ id: "unit-tests", name: "make test", executable: "make", args: ["test"], from: "Makefile" });
    }
  }
  // Two ecosystems can both offer "unit-tests"; ids must be unique.
  const seen = new Map<string, number>();
  return found.map((c) => {
    const n = (seen.get(c.id) ?? 0) + 1;
    seen.set(c.id, n);
    return n === 1 ? c : { ...c, id: `${c.id}-${c.executable}` };
  });
}

/** The ref a change is most likely compared with in this clone. */
export async function detectBase(root: string): Promise<string> {
  const ask = (...args: string[]) =>
    git(root, args).then(
      (s) => s.trim(),
      () => "",
    );
  const head = await ask("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
  if (head) return head;
  for (const ref of ["origin/main", "origin/master"]) {
    if (await ask("rev-parse", "--verify", "--quiet", `refs/remotes/${ref}`)) return ref;
  }
  if (await ask("remote")) return "origin/main";
  // No remote: compare with the local main branch, or, when on it, with the last commit.
  const current = await ask("symbolic-ref", "--quiet", "--short", "HEAD");
  for (const ref of ["main", "master"]) {
    if (ref !== current && (await ask("rev-parse", "--verify", "--quiet", `refs/heads/${ref}`))) return ref;
  }
  return "HEAD";
}
