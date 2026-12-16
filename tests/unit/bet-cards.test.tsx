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

describe("bankroll-scaled stakes", () => {
  it("rounds the displayed single stake and preserves the source stake", () => {
    const bet = { ...board.bets[0]!, stake: 44 };
    render(<BetCard bet={bet} data={board} scale={0.5} />);

    expect(screen.getByText("($44)").parentElement).toHaveTextContent("$20 ($44)");
  });

  it("uses the same rounded stake in parlay instructions", () => {
    const bet = { ...board.bets[1]!, stake: 44 };
    render(<ParlayCard bet={bet} data={board} scale={0.5} />);

    expect(screen.getByText("$20 on the Parlay line")).toBeInTheDocument();
    expect(screen.getByText("($44)").parentElement).toHaveTextContent("$20 ($44)");
  });
});
