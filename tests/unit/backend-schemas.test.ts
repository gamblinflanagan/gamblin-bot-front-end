import { describe, expect, it } from "vitest";
import { boardResponseSchema, recordResponseSchema, statusResponseSchema } from "@/lib/board/backend-schemas";
import { board, record, status } from "@/tests/fixtures/board";
import shapeBoard from "../fixtures/backend-shape-data.json";

function omit(value: object, ...keys: string[]) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

describe("boardResponseSchema", () => {
  it("accepts real-shape slipIds variants and nullable upstream bet and leg fields", () => {
    const parsed = boardResponseSchema.parse(shapeBoard);

    expect(parsed.bets[0]).toMatchObject({ ga: null, gb: null, slipIds: [101, 202] });
    expect(parsed.bets[0]?.legs?.[0]).toMatchObject({ side: null, ga: null, gb: null });
    expect(parsed.bets[1]?.slipIds).toBeNull();
    expect(parsed.bets[2]).toMatchObject({
      kind: null,
      league: null,
      book: null,
      start: null,
      ga: null,
      gb: null,
      market: null,
      side: null,
      price: null,
      stake: null,
    });
    expect("slipIds" in parsed.bets[2]!).toBe(false);
    expect(parsed.bets[3]?.slipIds).toEqual(["invented-slip-a", "invented-slip-b"]);
    expect(parsed.addAll?.web).toBeNull();
  });
  it("accepts a sanitized board with null and textual notes, null summaries, and an empty ledger", () => {
    const parsed = boardResponseSchema.parse({
      ...board,
      bets: [
        { ...board.bets[0]!, note: "Invented note text" },
        { ...board.bets[1]!, note: null },
      ],
      today: { ...board.today, roi: null },
      alertsNote: null,
      mine: {},
    });

    expect(parsed.bets[0]?.note).toBe("Invented note text");
    expect(parsed.bets[1]?.note).toBeNull();
    expect(parsed.today.roi).toBeNull();
    expect(parsed.alertsNote).toBeNull();
    expect(parsed.mine).toEqual({});
  });

  it("normalizes an omitted note to null", () => {
    const parsed = boardResponseSchema.parse({ ...board, bets: [omit(board.bets[0]!, "note")] });
    expect(parsed.bets[0]?.note).toBeNull();
  });

  it("normalizes every other omitted nullable bet and board field to null", () => {
    const input = omit(
      {
        ...board,
        bets: [omit(board.bets[0]!, "eventId", "fdName", "line", "app", "web")],
        today: omit(board.today, "roi"),
      },
      "addAll",
      "alertsNote",
    );
    const parsed = boardResponseSchema.parse(input);

    expect(parsed.bets[0]).toMatchObject({ eventId: null, fdName: null, line: null, app: null, web: null });
    expect(parsed.today.roi).toBeNull();
    expect(parsed.addAll).toBeNull();
    expect(parsed.alertsNote).toBeNull();
  });

  it("accepts optional why text and a string slipIds array", () => {
    const parsed = boardResponseSchema.parse({
      ...board,
      bets: [{ ...board.bets[0]!, why: "Invented explanation", slipIds: ["invented-slip-1", "invented-slip-2"] }],
    });

    expect(parsed.bets[0]).toMatchObject({ why: "Invented explanation", slipIds: ["invented-slip-1", "invented-slip-2"] });
  });

  it("accepts unknown upstream league and kind strings", () => {
    const parsed = boardResponseSchema.parse({
      ...board,
      bets: [{ ...board.bets[0]!, league: "invented-league", kind: "invented-kind" }],
    });

    expect(parsed.bets[0]).toMatchObject({ league: "invented-league", kind: "invented-kind" });
    expect(parsed.invalidBetCount).toBe(0);
  });

  it("omits a bet missing its backend-guaranteed key and reports its safe issue path", () => {
    const parsed = boardResponseSchema.safeParse({ ...board, bets: [omit(board.bets[0]!, "key")] });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.bets).toEqual([]);
      expect(parsed.data.invalidBetCount).toBe(1);
      expect(parsed.data.invalidBetIssues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ["bets", 0, "key"], code: "invalid_type" }),
      ]));
    }
  });

  it("still rejects a malformed board envelope", () => {
    const parsed = boardResponseSchema.safeParse(omit(board, "partner"));

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ["partner"], code: "invalid_type" }),
      ]));
    }
  });
});

describe("statusResponseSchema", () => {
  it("accepts the sanitized status fixture", () => {
    expect(statusResponseSchema.parse(status)).toEqual(status);
  });

  it("normalizes omitted nullable status fields to null", () => {
    const parsed = statusResponseSchema.parse(omit(
      status,
      "snapshotOrigin",
      "lastAttemptAt",
      "lastOutcome",
      "lastError",
      "nextAttemptAt",
    ));

    expect(parsed).toMatchObject({
      snapshotOrigin: null,
      lastAttemptAt: null,
      lastOutcome: null,
      lastError: null,
      nextAttemptAt: null,
    });
  });
});

describe("recordResponseSchema nullable omissions", () => {
  it("normalizes omitted row, offered, and placement fields without relaxing required fields", () => {
    const placement = board.mine["placed-1"]!;
    const row = {
      key: "invented-row",
      status: "placed",
      offered: omit({ side: "ALPHA", price: -110, stake: 25, at: board.checkedAt }, "side", "price", "stake", "at"),
      placed: omit(placement, "line", "result", "score", "pnl"),
      late: false,
    };
    const parsed = recordResponseSchema.parse({ ...record, rows: [row] });

    expect(parsed.rows[0]).toMatchObject({
      start: null,
      eventId: null,
      kind: null,
      match: null,
      market: null,
      book: null,
      league: null,
      offered: { side: null, price: null, stake: null, at: null },
      placed: { line: null, result: null, score: null, pnl: null },
      skipped: null,
      result: null,
      score: null,
      pnl: null,
    });
  });
});
