import { spawn } from "node:child_process";
import { cp, lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeploySkippedPath } from "./lambda-deploy-rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "lambda-package");
const temporary = await mkdtemp(path.join(tmpdir(), "gamblin-lambda-deploy-"));
const copy = path.join(temporary, "lambda-package");

try {
  await cp(source, copy, {
    recursive: true,
    verbatimSymlinks: true,
    filter: async (sourcePath) => {
      const relative = path.relative(source, sourcePath);
      if (!relative) return true;
      const details = await lstat(sourcePath);
      if (details.isSymbolicLink()) return false;
      return !isDeploySkippedPath(relative, details.isDirectory());
    },
  });
  console.log("Deploy simulation: running smoke tests from a filtered temporary copy.");

  const child = spawn(process.execPath, [path.join(root, "scripts", "test-lambda-headers.mjs"), copy], {
    cwd: root,
    env: {},
    stdio: "inherit",
  });
  const result = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  if (result.code !== 0 || result.signal) {
    throw new Error(`Deploy-copy smoke test failed (exit ${result.code ?? "none"}, signal ${result.signal ?? "none"}).`);
  }
  console.log("PASS deploy simulation: filtered copy retained all required runtime files.");
} finally {
  await rm(temporary, { recursive: true, force: true });
}
