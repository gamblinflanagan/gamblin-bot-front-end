import path from "node:path";

export function isDeploySkippedPath(relative, isDirectory = false) {
  const normalized = relative.split(path.sep).join("/");
  const segments = normalized.split("/");
  const name = segments.at(-1) || "";

  if (isDirectory && name.startsWith(".") && name !== ".next") return true;
  if (segments.includes(".git")) return true;
  if (normalized === "node_modules/.cache" || normalized.includes("node_modules/.cache/")) return true;

  return (
    name === ".env" ||
    name.startsWith(".env.") ||
    name === ".npmrc" ||
    name === ".netrc" ||
    name.endsWith(".pem") ||
    name.endsWith(".key") ||
    name.startsWith("id_rsa")
  );
}
