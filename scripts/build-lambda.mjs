import { spawnSync } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { isDeploySkippedPath } from "./lambda-deploy-rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standalone = path.join(root, ".next", "standalone");
const output = path.join(root, "lambda-package");
const maximumBytes = 512 * 1024 * 1024;

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

function shouldCopy(sourceRoot, source) {
  const relative = path.relative(sourceRoot, source);
  const normalized = relative.split(path.sep).join("/").toLowerCase();
  if (
    normalized.includes("/node_modules/sharp") ||
    normalized.startsWith("node_modules/sharp") ||
    normalized.includes("@img+sharp-") ||
    normalized.includes("/node_modules/@img/") ||
    normalized.includes("/node_modules/@next/swc-") ||
    normalized.startsWith("node_modules/@next/swc-")
  ) {
    return false;
  }

  if (isDeploySkippedPath(relative)) return false;
  const segments = relative.split(path.sep).map((segment) => segment.toLowerCase());
  return !segments.some(
    (segment) =>
      segment === ".neon" ||
      segment === "test" ||
      segment === "tests" ||
      segment === "__tests__" ||
      segment === "playwright-report" ||
      /\.(test|spec)\.[^.]+$/.test(segment),
  );
}

async function cleanNodeModules(staging) {
  const modules = path.join(staging, "node_modules");
  const removed = [];

  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      const relative = path.relative(staging, target);
      const details = await lstat(target);
      if (entry.name.startsWith(".") || isDeploySkippedPath(relative, details.isDirectory())) {
        removed.push(relative.split(path.sep).join("/"));
        await rm(target, { recursive: true, force: true });
        continue;
      }
      if (details.isSymbolicLink()) {
        throw new Error(`Unexpected symlink in hoisted node_modules: ${relative}`);
      }
      if (details.isDirectory()) await visit(target);
    }
  }

  await visit(modules);
  return removed.sort();
}

async function installProductionModules() {
  const staging = await mkdtemp(path.join(tmpdir(), "gamblin-lambda-install-"));
  try {
    await Promise.all(
      ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"].map((file) =>
        cp(path.join(root, file), path.join(staging, file)),
      ),
    );
    const env = { CI: "1" };
    for (const name of ["PATH", "HOME", "TMPDIR"]) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const install = spawnSync(
      "pnpm",
      ["install", "--prod", "--frozen-lockfile", "--node-linker=hoisted", "--ignore-scripts", "--no-optional"],
      { cwd: staging, env, stdio: "inherit" },
    );
    if (install.error) throw install.error;
    if (install.status !== 0) throw new Error(`Hoisted production install failed with exit code ${install.status}.`);

    const removed = await cleanNodeModules(staging);
    for (const relative of removed) console.log(`Removed from Lambda node_modules: ${relative}`);
    await cp(path.join(staging, "node_modules"), path.join(output, "node_modules"), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => shouldCopy(staging, source),
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function inspect(directory) {
  let bytes = 0;
  const nativeBinaries = [];
  const wrongPlatformBinaries = [];
  const symlinks = [];
  const hiddenDirectories = [];
  const hiddenEntries = [];
  const prohibited = new Set();

  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      const relative = path.relative(directory, target);
      const normalized = relative.split(path.sep).join("/");
      const details = await lstat(target);
      if (details.isSymbolicLink()) {
        symlinks.push(normalized);
        bytes += details.size;
        continue;
      }

      if (entry.name.startsWith(".")) {
        if (details.isDirectory()) hiddenDirectories.push(normalized);
        if (relative !== ".next") hiddenEntries.push(normalized);
      }
      if (isDeploySkippedPath(relative, details.isDirectory())) prohibited.add(normalized);

      const lowerName = entry.name.toLowerCase();
      const segments = relative.split(path.sep).map((segment) => segment.toLowerCase());
      if (
        lowerName.startsWith(".env") ||
        /\.(test|spec)\.[^.]+$/.test(lowerName) ||
        segments.some((segment) =>
          [".neon", "test", "tests", "__tests__", "playwright-report"].includes(segment),
        )
      ) {
        prohibited.add(normalized);
      }

      if (details.isDirectory()) {
        await visit(target);
        continue;
      }

      if (lowerName.endsWith(".node")) {
        const lowerPath = normalized.toLowerCase();
        if (!lowerPath.includes("linux") || !(lowerPath.includes("arm64") || lowerPath.includes("aarch64"))) {
          wrongPlatformBinaries.push(normalized);
        }
        nativeBinaries.push(normalized);
      }
      bytes += details.size;
    }
  }

  await visit(directory);
  return {
    bytes,
    nativeBinaries,
    wrongPlatformBinaries,
    symlinks,
    hiddenDirectories,
    hiddenEntries,
    prohibited: [...prohibited],
  };
}

if (!(await exists(path.join(standalone, "server.js")))) {
  throw new Error("Standalone server.js is missing. Run pnpm build first.");
}
if (!(await exists(path.join(root, ".next", "static")))) {
  throw new Error("Next.js static output is missing. Run pnpm build first.");
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(standalone, output, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (source) => {
    const relative = path.relative(standalone, source);
    if (relative === "node_modules" || relative.startsWith(`node_modules${path.sep}`)) return false;
    return shouldCopy(standalone, source);
  },
});
await cp(path.join(root, ".next", "static"), path.join(output, ".next", "static"), { recursive: true });
if (await exists(path.join(root, "public"))) {
  await cp(path.join(root, "public"), path.join(output, "public"), {
    recursive: true,
    filter: (source) => shouldCopy(path.join(root, "public"), source),
  });
}
await installProductionModules();

const launcher = await build({
  entryPoints: [path.join(root, "index.js")],
  outfile: path.join(output, "index.js"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  banner: {
    js: "import { createRequire as __lambdaCreateRequire } from 'node:module'; const require = __lambdaCreateRequire(import.meta.url);",
  },
  external: ["./server.js"],
  metafile: true,
  logLevel: "silent",
});
const sdkIncluded = Object.keys(launcher.metafile.inputs).some((input) =>
  input.split(path.sep).join("/").includes("@aws-sdk/client-ssm/"),
);
if (!sdkIncluded) throw new Error("Lambda launcher bundle does not include @aws-sdk/client-ssm.");
await writeFile(
  path.join(output, "package.json"),
  `${JSON.stringify(
    {
      name: "gamblin-bot-frontend-lambda",
      private: true,
      type: "module",
      engines: { node: ">=24 <25" },
    },
    null,
    2,
  )}\n`,
);

const audit = await inspect(output);
if (audit.symlinks.length > 0) throw new Error(`Lambda package contains symlinks: ${audit.symlinks.join(", ")}`);
if (audit.hiddenEntries.length > 0) {
  throw new Error(`Lambda package contains hidden entries other than .next: ${audit.hiddenEntries.join(", ")}`);
}
if (audit.prohibited.length > 0) {
  throw new Error(`Lambda package contains prohibited or deploy-skipped files: ${audit.prohibited.join(", ")}`);
}
if (audit.wrongPlatformBinaries.length > 0) {
  throw new Error(`Native binaries are not built for Linux arm64: ${audit.wrongPlatformBinaries.join(", ")}`);
}
if (audit.bytes > maximumBytes) throw new Error("Lambda package exceeds the 512 MB Web Functions unzipped limit.");

const packageRequire = createRequire(path.join(output, "package.json"));
let nextResolution;
try {
  nextResolution = packageRequire.resolve("next");
} catch {
  throw new Error("Lambda package cannot resolve 'next' from its package root.");
}
const relativeNextResolution = path.relative(output, nextResolution);
if (
  relativeNextResolution === ".." ||
  relativeNextResolution.startsWith(`..${path.sep}`) ||
  path.isAbsolute(relativeNextResolution)
) {
  throw new Error(`Resolved Next.js entry is outside the Lambda package: ${relativeNextResolution}`);
}

console.log(
  `Lambda self-check: ${audit.symlinks.length} symlinks; hidden directories (${audit.hiddenDirectories.length}): ${audit.hiddenDirectories.join(", ") || "none"}; no deploy-skipped entries.`,
);
console.log(`Lambda self-check: require.resolve('next') passed: ${relativeNextResolution.split(path.sep).join("/")}`);
if (audit.nativeBinaries.length === 0) {
  console.log("Native binary audit: no native binaries; optional SWC/Sharp image processing is excluded.");
} else {
  console.log(`Native binary audit (Linux arm64): ${audit.nativeBinaries.join(", ")}`);
}
console.log(`Lambda package size: ${audit.bytes} bytes (${(audit.bytes / 1024 / 1024).toFixed(2)} MiB; limit 512.00 MiB).`);
console.log("Lambda package assembled without environment files, project tests, .neon content, or symlinks.");
