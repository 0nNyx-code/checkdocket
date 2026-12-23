// Compiles the optional subreaper supervisor. Never fails the build: without
// a C compiler (or off Linux) checkdocket falls back to process-group cleanup
// only, and says so in the receipt.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)); // scripts/ -> repo root
const out = join(root, "dist", "supervisor", "cd-supervisor");

if (process.platform !== "linux") {
  console.log("supervisor: skipped (not Linux)");
  process.exit(0);
}
for (const compiler of ["cc", "gcc", "clang"]) {
  const probe = spawnSync(compiler, ["--version"], { encoding: "utf8" });
  if (probe.error) continue;
  mkdirSync(join(root, "dist", "supervisor"), { recursive: true });
  const build = spawnSync(compiler, ["-O2", "-Wall", "-o", out, join(root, "src", "executor", "supervisor.c")], {
    encoding: "utf8",
  });
  if (build.status === 0 && existsSync(out)) {
    chmodSync(out, 0o755);
    console.log(`supervisor: built with ${compiler}`);
    process.exit(0);
  }
  console.error(`supervisor: ${compiler} failed:\n${build.stderr ?? ""}`);
}
console.log("supervisor: no usable C compiler; process-group cleanup only");
