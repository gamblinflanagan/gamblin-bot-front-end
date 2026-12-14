import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStartedFilter } from "@/lib/board/use-started-filter";
import type { Bet } from "@/lib/board/types";
import { board } from "../fixtures/board";

const NOW = Date.parse("2026-11-10T12:00:00.000Z");

function betAt(key: string, offsetMs: number, kind = "single"): Bet {
  const template = kind === "parlay" ? board.bets[1]! : board.bets[0]!;
  return { ...template, key, kind, start: new Date(NOW + offsetMs).toISOString() };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useStartedFilter", () => {
  it("removes past starts immediately and keeps future starts", () => {
    const bets = [betAt("past", -1_000), betAt("future", 60_000)];
    const { result } = renderHook(() => useStartedFilter(bets));

    expect(result.current.map((bet) => bet.key)).toEqual(["future"]);
    expect(bets.map((bet) => bet.key)).toEqual(["past", "future"]);
  });

  it("removes each bet at its start and reschedules the next without fetching", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bets = [betAt("first", 60_000), betAt("second", 120_000)];
    const { result } = renderHook(() => useStartedFilter(bets));

    act(() => vi.advanceTimersByTime(61_000));
    expect(result.current.map((bet) => bet.key)).toEqual(["second"]);

    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filters replacement bets using the current time and clears the previous timer", () => {
    const { result, rerender } = renderHook(
      ({ bets }: { bets: Bet[] }) => useStartedFilter(bets),
      { initialProps: { bets: [betAt("initial", 60_000)] } },
    );
    expect(vi.getTimerCount()).toBe(1);

    vi.setSystemTime(NOW + 61_000);
    rerender({ bets: [betAt("new-past", -1_000), betAt("new-future", 120_000)] });

    expect(result.current.map((bet) => bet.key)).toEqual(["new-future"]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps null, missing, and invalid start values visible", () => {
    const missing = betAt("missing", 60_000);
    delete (missing as { start?: string | null }).start;
    const bets = [
      { ...betAt("null", 60_000), start: null },
      missing,
      { ...betAt("invalid", 60_000), start: "not-a-date" },
    ];
    const { result } = renderHook(() => useStartedFilter(bets));

    expect(result.current.map((bet) => bet.key)).toEqual(["null", "missing", "invalid"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("re-evaluates immediately on window focus", () => {
    const { result } = renderHook(() => useStartedFilter([betAt("past-after-focus", 60_000)]));
    vi.setSystemTime(NOW + 61_000);

    act(() => window.dispatchEvent(new Event("focus")));

    expect(result.current).toEqual([]);
  });

  it("re-evaluates immediately when the document becomes visible", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { result } = renderHook(() => useStartedFilter([betAt("past-after-visible", 60_000)]));
    vi.setSystemTime(NOW + 61_000);

    act(() => document.dispatchEvent(new Event("visibilitychange")));

    expect(result.current).toEqual([]);
  });

  it("caps distant timeouts and clears timers on replacement and unmount", () => {
    const timeoutSpy = vi.spyOn(window, "setTimeout");
    const distant = 2_147_483_647 + 60_000;
    const { rerender, unmount } = renderHook(
      ({ bets }: { bets: Bet[] }) => useStartedFilter(bets),
      { initialProps: { bets: [betAt("distant", distant)] } },
    );

    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2_147_483_647);
    expect(vi.getTimerCount()).toBe(1);
    rerender({ bets: [betAt("replacement", 60_000)] });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
