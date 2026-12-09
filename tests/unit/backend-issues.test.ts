import { describe, expect, it } from "vitest";
import { z } from "zod";
import { formatBackendIssues } from "@/lib/backend-issues";
import { boardResponseSchema } from "@/lib/board/backend-schemas";
import { board } from "@/tests/fixtures/board";

describe("formatBackendIssues", () => {
  it("formats a nested array mismatch without including its value", () => {
    const result = boardResponseSchema.safeParse({
      ...board,
      bets: [{ ...board.bets[0]!, slipIds: [42] }],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const lines = formatBackendIssues(result.error.issues);
      expect(lines).toEqual(["bets[].slipIds[]: invalid_type (expected string, received number)"]);
      expect(lines.join("\n")).not.toContain("42");
    }
  });

  it("deduplicates identical normalized paths and prints their count", () => {
    const bet = { ...board.bets[0]!, slipIds: [42] };
    const result = boardResponseSchema.safeParse({ ...board, bets: [bet, bet] });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatBackendIssues(result.error.issues)).toEqual([
        "bets[].slipIds[]: invalid_type (expected string, received number) x2",
      ]);
    }
  });

  it("caps output at 20 distinct single-line issues without messages or values", () => {
    const issues = Array.from({ length: 25 }, (_, index) => ({
      code: "custom",
      path: [`field${index}`],
      message: "private-value-marker",
      input: "private-value-marker",
    })) as z.core.$ZodIssue[];
    const lines = formatBackendIssues(issues);

    expect(lines).toHaveLength(20);
    expect(lines[0]).toBe("field0: custom");
    expect(lines[19]).toBe("field19: custom");
    expect(lines.join("\n")).not.toContain("private-value-marker");
    for (const line of lines) expect(line).not.toMatch(/[\r\n]/);
  });
});
