import { readFile } from "node:fs/promises";
import { boardResponseSchema, statusResponseSchema } from "@/lib/board/backend-schemas";
import { formatBackendIssues } from "@/lib/backend-issues";

const files = process.argv.slice(2);
if (files.length !== 2) {
  console.error("Usage: pnpm check:shape <data.json> <status.json>");
  process.exitCode = 1;
} else {
  try {
    const [boardText, statusText] = await Promise.all(files.map((file) => readFile(file, "utf8")));
    const boardInput: unknown = JSON.parse(boardText);
    const statusInput: unknown = JSON.parse(statusText);
    const boardResult = boardResponseSchema.safeParse(boardInput);
    const statusResult = statusResponseSchema.safeParse(statusInput);
    const issues = [
      ...(boardResult.success ? boardResult.data.invalidBetIssues : boardResult.error.issues),
      ...(statusResult.success ? [] : statusResult.error.issues),
    ];

    if (issues.length > 0) {
      for (const line of formatBackendIssues(issues)) console.log(line);
      process.exitCode = 1;
    } else {
      console.log("ok");
    }
  } catch {
    console.error("Unable to read or parse the supplied JSON files.");
    process.exitCode = 1;
  }
}
