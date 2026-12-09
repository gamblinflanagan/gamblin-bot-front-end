import { z } from "zod";

const maximumIssueLines = 20;

function formatPath(path: PropertyKey[]): string {
  let formatted = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      formatted += "[]";
      continue;
    }
    const property = String(segment).replace(/[\r\n]+/g, " ");
    formatted += formatted ? `.${property}` : property;
  }
  return formatted || "<root>";
}

export function formatBackendIssues(issues: z.core.$ZodIssue[]): string[] {
  const counts = new Map<string, number>();

  for (const issue of issues) {
    let line = `${formatPath(issue.path)}: ${issue.code ?? "validation_error"}`;
    if (issue.code === "invalid_type" && "expected" in issue && typeof issue.expected === "string") {
      const received = /, received ([a-z][a-z0-9_]*)$/.exec(issue.message)?.[1] ?? z.core.util.parsedType(issue.input);
      line += ` (expected ${issue.expected}, received ${received})`;
    }
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }

  return [...counts].slice(0, maximumIssueLines).map(([line, count]) => count > 1 ? `${line} x${count}` : line);
}
