import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardPage } from "@/components/board/board-page";
import { useRecord } from "@/lib/board/use-record";
import type { Bet } from "@/lib/board/types";
import { board, record, status } from "../fixtures/board";

vi.mock("@/lib/board/use-record", () => ({ useRecord: vi.fn() }));

const NOW = Date.parse("2026-11-10T12:00:00.000Z");
const ADD_ALL = { n: 2, app: "https://example.test/add-all-app", web: "https://example.test/add-all-web" };
const ADD_ALL_WARNING = "Some bets have started, so Add all is off. Add the remaining bets one at a time.";

function betAt(key: string, offsetMs: number, kind = "single"): Bet {
  const template = kind === "parlay" ? board.bets[1]! : board.bets[0]!;
  return {
    ...template,
    key,
    kind,
    side: `${key} selection`,
    start: new Date(NOW + offsetMs).toISOString(),
    legs: template.legs?.map((leg, index) => ({ ...leg, side: `${key} leg ${index}` })),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  localStorage.clear();
  vi.mocked(useRecord).mockReturnValue({ data: record, error: null, loading: false, lastSuccessAt: 1, refresh: vi.fn() });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BoardPage", () => {
  it("renders cards, working sportsbook links, and disabled write controls", () => {
    render(<BoardPage data={board} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByRole("heading", { name: "Roy’s picks board" })).toBeInTheDocument();
    expect(screen.getByText("ALPHA -2.5", { selector: ".flex-1" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "FanDuel app" })[0]).toHaveAttribute("href", "https://example.com/app");
    expect(screen.getAllByRole("button", { name: "I placed it" })[0]).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Skip" })[0]).toBeDisabled();
    expect(screen.queryByRole("link", { name: /Tracking/ })).not.toBeInTheDocument();
  });

  it("persists bankroll scaling and the selected record tab", async () => {
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    render(<BoardPage data={board} status={status} error={null} lastSuccessAt={1} />);

    await user.type(screen.getByLabelText("Your bankroll ($)"), "500");
    expect(localStorage.getItem("pb-mybank")).toBe("500");
    expect(screen.getByText(/stakes scaled to your bankroll/)).toHaveTextContent("basketball ×0.5");
    expect(screen.getByText("($100)").parentElement).toHaveTextContent("$50 ($100)");

    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(localStorage.getItem("pb-tab")).toBe("record");
    expect(screen.getByText("By day")).toBeInTheDocument();
    expect(vi.mocked(useRecord).mock.lastCall?.[0]).toBe(true);
  });

  it("restores preferences and dismisses the alert topic", async () => {
    localStorage.setItem("pb-tab", "placed");
    localStorage.setItem("pb-mybank", "250");
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    render(<BoardPage data={board} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText(/BETA \+3\.5/, { selector: ".font-bold" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your bankroll ($)")).toHaveValue("250");

    await user.click(screen.getByRole("button", { name: /To place/ }));
    await user.click(screen.getByRole("link", { name: "Hide this" }));
    expect(localStorage.getItem("pb-alert-tip")).toBe("test-topic");
    expect(screen.queryByText("Get a ping when new bets arrive")).not.toBeInTheDocument();
  });

  it("renders valid bets beside an exact invalid-bet notice", () => {
    render(<BoardPage data={{ ...board, bets: [board.bets[0]!], invalidBetCount: 1 }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText("ALPHA -2.5", { selector: ".flex-1" })).toBeInTheDocument();
    expect(screen.getByText("1 bet could not be displayed")).toBeInTheDocument();
    expect(screen.queryByText(/bets\[\]/)).not.toBeInTheDocument();
  });

  it("shows a clear zero-valid-bets state and keeps the count visible on other tabs", async () => {
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    render(<BoardPage data={{ ...board, bets: [], invalidBetCount: 2 }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText("No valid bets available")).toBeInTheDocument();
    expect(screen.getByText("2 bets could not be displayed")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("2 bets could not be displayed")).toBeInTheDocument();
  });

  it("uses the generic card and neutral result styling for unknown upstream strings", async () => {
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    const unknownBet = { ...board.bets[0]!, kind: "invented-kind", league: "invented-league" };
    const unknownPlacement = { ...board.mine["placed-1"]!, league: "invented-league", result: "invented-result" };
    render(<BoardPage data={{ ...board, bets: [unknownBet], mine: { "placed-1": unknownPlacement } }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText("Other league")).toBeInTheDocument();
    expect(screen.getByText("ALPHA -2.5", { selector: ".flex-1" })).toBeInTheDocument();
    expect(screen.queryByText("Parlay, one ticket")).not.toBeInTheDocument();
    expect(screen.queryByText("invented-league")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Placed/ }));
    expect(screen.getByText("updated")).toBeInTheDocument();
    expect(screen.queryByText("invented-result")).not.toBeInTheDocument();
  });

  it("hides past singles on first render and counts only upcoming bets", () => {
    const past = betAt("past-single", -1_000);
    const future = betAt("future-single", 60_000);
    render(<BoardPage data={{ ...board, bets: [past, future] }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.queryByText("past-single selection")).not.toBeInTheDocument();
    expect(screen.getByText("future-single selection")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /To place/ })).getByText("1")).toBeInTheDocument();
  });

  it("filters parlays by bet-level start and preserves the future parlay count", () => {
    const past = betAt("past-parlay", -1_000, "parlay");
    const future = betAt("future-parlay", 60_000, "parlay");
    render(<BoardPage data={{ ...board, bets: [past, future] }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.queryByText("past-parlay leg 0")).not.toBeInTheDocument();
    expect(screen.getByText("future-parlay leg 0")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Parlays · 1" })).toBeInTheDocument();
  });

  it("keeps null, missing, and invalid starts visible with unavailable-time text", () => {
    const nullStart = { ...betAt("null-start", 60_000), start: null };
    const missingStart = betAt("missing-start", 60_000);
    delete (missingStart as { start?: string | null }).start;
    const invalidStart = { ...betAt("invalid-start", 60_000), start: "not-a-date" };
    render(<BoardPage data={{ ...board, bets: [nullStart, missingStart, invalidStart] }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText("null-start selection")).toBeInTheDocument();
    expect(screen.getByText("missing-start selection")).toBeInTheDocument();
    expect(screen.getByText("invalid-start selection")).toBeInTheDocument();
    expect(screen.getAllByText("start time unavailable")).toHaveLength(3);
  });

  it("removes cards at successive start times without refetching", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<BoardPage data={{ ...board, bets: [betAt("first", 60_000), betAt("second", 120_000)] }} status={status} error={null} lastSuccessAt={1} />);

    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.queryByText("first selection")).not.toBeInTheDocument();
    expect(screen.getByText("second selection")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /To place/ })).getByText("1")).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.queryByText("second selection")).not.toBeInTheDocument();
    expect(screen.getByText("No upcoming bets right now")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not flash an already-started bet from a replacement poll result", () => {
    const { rerender } = render(<BoardPage data={{ ...board, bets: [betAt("initial", 120_000)] }} status={status} error={null} lastSuccessAt={1} />);
    vi.setSystemTime(NOW + 61_000);

    rerender(<BoardPage data={{ ...board, bets: [betAt("new-started", 30_000)] }} status={status} error={null} lastSuccessAt={2} />);

    expect(screen.queryByText("new-started selection")).not.toBeInTheDocument();
    expect(screen.getByText("No upcoming bets right now")).toBeInTheDocument();
  });

  it("shows the add-all warning for a past single on first render without changing invalid counts", () => {
    render(<BoardPage data={{ ...board, bets: [betAt("started", -1_000)], invalidBetCount: 2, addAll: ADD_ALL }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText("No upcoming bets right now")).toBeInTheDocument();
    expect(screen.queryByText("No valid bets available")).not.toBeInTheDocument();
    expect(screen.getByText("2 bets could not be displayed")).toBeInTheDocument();
    expect(screen.getByText(ADD_ALL_WARNING)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Add all/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "browser" })).not.toBeInTheDocument();
  });

  it("shows add-all links when no singles have started", () => {
    render(<BoardPage data={{ ...board, bets: [betAt("future", 60_000)], addAll: ADD_ALL }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByRole("link", { name: "Add all 2 (app)" })).toHaveAttribute("href", ADD_ALL.app);
    expect(screen.getByRole("link", { name: "browser" })).toHaveAttribute("href", ADD_ALL.web);
    expect(screen.queryByText(ADD_ALL_WARNING)).not.toBeInTheDocument();
  });

  it("disables add-all when a single starts without refetching or removing remaining bet links", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<BoardPage data={{ ...board, bets: [betAt("first", 60_000), betAt("second", 120_000)], addAll: ADD_ALL }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByRole("link", { name: "Add all 2 (app)" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(61_000));

    expect(screen.getByText(ADD_ALL_WARNING)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Add all/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "browser" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "FanDuel app" })).toHaveAttribute("href", "https://example.com/app");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps add-all links when only a parlay has started", () => {
    render(<BoardPage data={{ ...board, bets: [betAt("started-parlay", -1_000, "parlay")], addAll: ADD_ALL }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByRole("link", { name: "Add all 2 (app)" })).toHaveAttribute("href", ADD_ALL.app);
    expect(screen.getByRole("link", { name: "browser" })).toHaveAttribute("href", ADD_ALL.web);
    expect(screen.queryByText(ADD_ALL_WARNING)).not.toBeInTheDocument();
  });

  it("keeps add-all links for a single with an invalid start", () => {
    const invalidStart = { ...betAt("invalid-start", 60_000), start: "not-a-date" };
    render(<BoardPage data={{ ...board, bets: [invalidStart], addAll: ADD_ALL }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByRole("link", { name: "Add all 2 (app)" })).toHaveAttribute("href", ADD_ALL.app);
    expect(screen.getByRole("link", { name: "browser" })).toHaveAttribute("href", ADD_ALL.web);
    expect(screen.queryByText(ADD_ALL_WARNING)).not.toBeInTheDocument();
  });

  it("leaves Placed and Record ledger history visible for started bets", async () => {
    const user = userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
    const placed = board.mine["placed-1"]!;
    vi.mocked(useRecord).mockReturnValue({
      data: {
        ...record,
        rows: [{
          key: placed.key,
          start: placed.start,
          eventId: "event-1",
          kind: placed.kind,
          match: placed.match,
          market: placed.market,
          book: placed.book,
          league: placed.league,
          status: "placed",
          offered: { side: placed.pick, price: placed.price, stake: placed.stake, at: placed.at },
          placed,
          skipped: null,
          result: null,
          score: null,
          pnl: null,
          late: false,
        }],
      },
      error: null,
      loading: false,
      lastSuccessAt: 1,
      refresh: vi.fn(),
    });
    localStorage.setItem("pb-tab", "placed");
    render(<BoardPage data={{ ...board, bets: [betAt("started", -1_000)] }} status={status} error={null} lastSuccessAt={1} />);

    expect(screen.getByText(/BETA \+3\.5/, { selector: ".font-bold" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("By day")).toBeInTheDocument();
    expect(screen.getByText(/BETA \+3\.5/, { selector: ".font-bold" })).toBeInTheDocument();
  });
});
