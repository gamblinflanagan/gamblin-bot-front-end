import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RefreshButton } from "@/components/board/refresh-button";
import { useManualRefresh } from "@/lib/board/use-manual-refresh";
import type { StatusData } from "@/lib/board/types";
import { status as statusFixture } from "@/tests/fixtures/board";

function Harness({ onRefresh, recordSelected, onRecordRefresh }: {
  onRefresh: () => void;
  recordSelected: boolean;
  onRecordRefresh: () => void;
}) {
  const refresh = useManualRefresh({ onRefresh, recordSelected, onRecordRefresh });
  return <RefreshButton {...refresh} />;
}

function renderHarness(recordSelected = false) {
  const onRefresh = vi.fn();
  const onRecordRefresh = vi.fn();
  const view = render(<Harness onRefresh={onRefresh} recordSelected={recordSelected} onRecordRefresh={onRecordRefresh} />);
  return { onRefresh, onRecordRefresh, ...view };
}

function status(overrides: Partial<StatusData> = {}): StatusData {
  return { ...statusFixture, ...overrides };
}

function accepted() {
  return Response.json({ accepted: true, requestedAt: "2026-12-18T12:00:00+00:00" }, { status: 202 });
}

function user() {
  return userEvent.setup({ advanceTimers: (delay) => vi.advanceTimersByTime(delay) });
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("manual board refresh", () => {
  it("waits for a changed attempt and finished collection, refetches, shows Updated, and fades", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z", collecting: false })))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z", collecting: true })))
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T11:00:00Z", collecting: true })))
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T11:00:00Z", collecting: false, lastOutcome: "source" })));
    vi.stubGlobal("fetch", fetchMock);
    const { onRefresh, onRecordRefresh } = renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();

    await advance(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await advance(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await advance(2_000);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(onRecordRefresh).not.toHaveBeenCalled();
    expect(screen.getByText("Updated")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST", cache: "no-store" });
    expect(fetchMock.mock.calls[1][1].body).toBeUndefined();

    await advance(4_200);
    expect(screen.queryByText("Updated")).not.toBeInTheDocument();
  });

  it("completes a joined run whose attempt started before the click and refreshes a newly selected Record tab", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T09:00:00Z", collecting: true })))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T11:00:00Z", collecting: false, lastOutcome: "fallback" })));
    vi.stubGlobal("fetch", fetchMock);
    const { onRefresh, onRecordRefresh, rerender } = renderHarness(false);

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    rerender(<Harness onRefresh={onRefresh} recordSelected={true} onRecordRefresh={onRecordRefresh} />);
    await advance(2_000);

    expect(screen.getByText("Updated")).toBeInTheDocument();
    expect(onRefresh).toHaveBeenCalledTimes(2);
    expect(onRecordRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows the retained-card message after a failed collection", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z" })))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T11:00:00Z", collecting: false, lastOutcome: "failed" }))));
    renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await advance(2_000);

    expect(screen.getByText("Couldn't get new data; showing the last card")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("supports an older backend once its changed attempt is written", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z" })))
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T11:00:00Z", lastOutcome: "source-empty" }))));
    renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await advance(2_000);
    expect(screen.getByText("Updated")).toBeInTheDocument();
  });

  it("shows a live 429 countdown and re-enables without polling", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(status()))
      .mockResolvedValueOnce(Response.json({ retryAfterSeconds: 65 }, { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Updated recently. Try again in 1:05")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    await advance(64_000);
    expect(screen.getByText("Updated recently. Try again in 0:01")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDisabled();
    await advance(1_000);
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(screen.getByText("Updated recently. You can refresh again.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows a session-expired message and login link for a 401", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(status()))
      .mockResolvedValueOnce(Response.json({ error: "Authentication required." }, { status: 401 })));
    renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText(/Your session has expired/)).toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it.each([
    ["502", Response.json({ error: "failed" }, { status: 502 })],
    ["504", Response.json({ error: "timeout" }, { status: 504 })],
    ["network", new Error("invented-network-error")],
  ])("shows a short %s error and re-enables", async (_label, failure) => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json(status()))
      .mockImplementationOnce(() => failure instanceof Error ? Promise.reject(failure) : Promise.resolve(failure)));
    renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByText("Couldn’t refresh right now. Try again.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("stops polling at the 90-second cap and leaves automatic polling to resume", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z" })))
      .mockResolvedValueOnce(accepted())
      .mockImplementation(() => Promise.resolve(Response.json(status({ lastAttemptAt: "2026-12-18T10:00:00Z", collecting: true }))));
    vi.stubGlobal("fetch", fetchMock);
    const { onRefresh } = renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await advance(90_000);

    expect(screen.getByText("Still working; the card will update automatically")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    const calls = fetchMock.mock.calls.length;
    await advance(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("prevents double-clicks and parallel POST requests", async () => {
    let resolveBaseline!: (response: Response) => void;
    const baseline = new Promise<Response>((resolve) => { resolveBaseline = resolve; });
    const fetchMock = vi.fn().mockReturnValueOnce(baseline);
    vi.stubGlobal("fetch", fetchMock);
    const { onRefresh } = renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    await user().click(screen.getByRole("button", { name: "Refreshing…" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    resolveBaseline(Response.json({ error: "Authentication required." }, { status: 401 }));
    await waitFor(() => expect(screen.getByText(/Your session has expired/)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts requests and clears all timers on unmount", async () => {
    const fetchMock = vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = renderHarness();

    await user().click(screen.getByRole("button", { name: "Refresh" }));
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    await act(async () => { await Promise.resolve(); });

    expect(signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
