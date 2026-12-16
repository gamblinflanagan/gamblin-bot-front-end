import { describe, expect, it } from "vitest";
import { american, roundStake, scaledStake, signed, stakeScale, usd } from "@/lib/board/format";
import type { Partner } from "@/lib/board/types";

const partner: Partner = { id: "roy", name: "Roy", bankroll: 600, cap: 100, nflBankroll: 200, fifaBankroll: 200, state: "nj" };

describe("board formatting", () => {
  it("formats American odds and currency", () => {
    expect(american(250)).toBe("+250");
    expect(american(-110)).toBe("-110");
    expect(usd(-1234.5, true)).toBe("-$1,234.50");
    expect(signed(50)).toBe("+$50.00");
  });

  it("scales each league by its bankroll share", () => {
    expect(stakeScale("nba", partner, "500")).toBe(0.3);
    expect(stakeScale("nfl", partner, "500")).toBe(0.1);
    expect(scaledStake(100, 0.3)).toBe(30);
    expect(stakeScale("nba", partner, "invalid")).toBe(1);
    expect(stakeScale("invented-league", partner, "500")).toBe(1);
    expect(stakeScale(null, partner, "500")).toBe(0.3);
  });

  it("rounds bankroll-scaled stakes to the nearest five dollars", () => {
    const inputs = [22, 7, 19, 26, 77, 3, 80, 163, 45, 17, 17, 9, 9, 53, 5, 31];
    const expected = [20, 5, 20, 25, 75, 5, 80, 165, 45, 15, 15, 10, 10, 55, 5, 30];

    expect(inputs.map(roundStake)).toEqual(expected);
    expect(scaledStake(44, 0.5)).toBe(20);
    expect(scaledStake(22.34, 1)).toBe(22.34);
  });
});
