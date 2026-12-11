import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BetCard, ParlayCard } from "@/components/board/bet-cards";
import { board } from "../fixtures/board";

describe("bet cards with missing matchups", () => {
  it("renders a neutral single-bet matchup label", () => {
    const bet = { ...board.bets[0]!, ga: null, gb: null };
    render(<BetCard bet={bet} data={board} scale={1} />);

    expect(screen.getByText("Matchup unavailable")).toBeInTheDocument();
  });

  it("renders neutral parlay-leg matchup labels instead of null names", () => {
    const bet = {
      ...board.bets[1]!,
      ga: null,
      gb: null,
      legs: [{ ...board.bets[1]!.legs![0]!, ga: null, gb: null }],
    };
    render(<ParlayCard bet={bet} data={board} scale={1} />);

    expect(screen.getByText(/Matchup unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/null v null/)).not.toBeInTheDocument();
  });
});
