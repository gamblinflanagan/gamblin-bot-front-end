import { cp, lstat, mkdir, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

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

function shouldCopy(source) {
  const relative = path.relative(standalone, source);
  const normalized = relative.split(path.sep).join("/").toLowerCase();
  if (
    normalized.includes("/node_modules/sharp") ||
    normalized.startsWith("node_modules/sharp") ||
    normalized.includes("@img+sharp-") ||
    normalized.includes("/node_modules/@img/")
  ) {
    return false;
  }

  const segments = relative.split(path.sep).map((segment) => segment.toLowerCase());
  return !segments.some(
    (segment) =>
      segment.startsWith(".env") ||
      segment === ".neon" ||
      segment === ".git" ||
      segment === "test" ||
      segment === "tests" ||
      segment === "__tests__" ||
      segment === "playwright-report" ||
      /\.(test|spec)\.[^.]+$/.test(segment),
  );
}

async function inspect(directory) {
  let bytes = 0;
  const nativeBinaries = [];
  const prohibited = [];

  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      const relative = path.relative(output, target);
      if (entry.isSymbolicLink()) {
        const resolved = await realpath(target);
        const linkTarget = path.relative(output, resolved);
        if (linkTarget === ".." || linkTarget.startsWith(`..${path.sep}`) || path.isAbsolute(linkTarget)) {
          throw new Error(`Lambda package contains an external symbolic link: ${relative}`);
        }
        bytes += (await lstat(target)).size;
        continue;
      }
      if (entry.isDirectory()) {
        await visit(target);
        continue;
      }

      const lowerName = entry.name.toLowerCase();
      if (lowerName.startsWith(".env") || /\.(test|spec)\.[^.]+$/.test(lowerName)) prohibited.push(relative);
      if (lowerName.endsWith(".node")) {
        const normalized = relative.split(path.sep).join("/").toLowerCase();
        if (!normalized.includes("linux") || !(normalized.includes("arm64") || normalized.includes("aarch64"))) {
          throw new Error(`Native binary is not built for Linux arm64: ${relative}`);
        }
        nativeBinaries.push(relative);
      }
      bytes += (await stat(target)).size;
    }
  }

  await visit(directory);
  return { bytes, nativeBinaries, prohibited };
}

if (!(await exists(path.join(standalone, "server.js")))) {
  throw new Error("Standalone server.js is missing. Run pnpm build first.");
}
if (!(await exists(path.join(root, ".next", "static")))) {
  throw new Error("Next.js static output is missing. Run pnpm build first.");
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(standalone, output, { recursive: true, verbatimSymlinks: true, filter: shouldCopy });
await cp(path.join(root, ".next", "static"), path.join(output, ".next", "static"), { recursive: true });
if (await exists(path.join(root, "public"))) {
  await cp(path.join(root, "public"), path.join(output, "public"), { recursive: true, filter: shouldCopy });
}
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

const { bytes, nativeBinaries, prohibited } = await inspect(output);
if (prohibited.length > 0) throw new Error(`Lambda package contains prohibited files: ${prohibited.join(", ")}`);

console.log(`Lambda package size: ${bytes} bytes (${(bytes / 1024 / 1024).toFixed(2)} MiB; limit 512.00 MiB).`);
if (nativeBinaries.length === 0) {
  console.log("Native binary audit: no native binaries; unused optional Sharp image processing is excluded.");
} else {
  console.log(`Native binary audit (Linux arm64): ${nativeBinaries.join(", ")}`);
}
if (bytes > maximumBytes) throw new Error("Lambda package exceeds the 512 MB Web Functions unzipped limit.");
console.log("Lambda package assembled without environment files, project tests, .neon content, or external symlinks.");
