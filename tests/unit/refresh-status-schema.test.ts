import { describe, expect, it } from "vitest";
import { statusResponseSchema } from "@/lib/board/backend-schemas";
import { status } from "@/tests/fixtures/board";

describe("manual refresh status schema", () => {
  it.each([true, false])("accepts collecting=%s", (collecting) => {
    expect(statusResponseSchema.parse({ ...status, collecting })).toEqual({ ...status, collecting });
  });

  it("accepts an older status response without collecting", () => {
    expect(statusResponseSchema.parse(status)).toEqual(status);
    expect(statusResponseSchema.parse(status)).not.toHaveProperty("collecting");
  });
});
