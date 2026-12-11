import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxyBackendRequest } from "@/lib/backend";
import { board, bucket, record, status } from "@/tests/fixtures/board";
import type { RecordData, RecordRow } from "@/lib/board/types";
import { getServerSession } from "@/lib/session";

vi.mock("@/lib/session", () => ({ getServerSession: vi.fn() }));

const apiKey = "synthetic-backend-key";
const markerNames = ["pin", "source", "phoneUrl", "phoneHost", "lan", "role", "now", "pulledAt", "unknown", "nestedUnknown"];

function markers(scope: string) {
  return Object.fromEntries(markerNames.map((name) => [name, `private-${scope}-${name}-marker`]));
}

function markerValues(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap((entry) => {
    if (typeof entry === "string") return entry.includes("marker") ? [entry] : [];
    return markerValues(entry);
  });
}

function successfulFetch(payload: unknown) {
  return vi.fn().mockResolvedValue(Response.json(payload, { headers: { "X-Backend-Private": "private-header-marker" } }));
}

function expectPrivateNoStore(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
}

async function expectMarkersRemoved(response: Response, payload: unknown) {
  const body = await response.text();
  const headers = JSON.stringify(Object.fromEntries(response.headers));
  for (const marker of [...markerValues(payload), "private-header-marker"]) {
    expect(body).not.toContain(marker);
    expect(headers).not.toContain(marker);
  }
  for (const name of markerNames) {
    expect(body).not.toContain(`"${name}":`);
    expect(headers).not.toContain(name);
  }
}

function recordWithRow(): RecordData {
  const placed = board.mine["placed-1"]!;
  const row: RecordRow = {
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
  };
  return {
    ...structuredClone(record),
    summary: {
      ...structuredClone(record.summary),
      today: { placed: bucket, byLeague: { nba: { placed: bucket } } },
    },
    rows: [row],
  };
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("BACKEND_API_URL", "https://backend.example.test/");
  vi.stubEnv("BACKEND_API_KEY", apiKey);
  vi.mocked(getServerSession).mockResolvedValue({ user: {}, session: {} } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Python backend proxy", () => {
  it("rejects anonymous production requests before calling Python", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required." });
    expectPrivateNoStore(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("strips private and unknown keys at every board depth and sends only explicit backend headers", async () => {
    const payload = {
      ...structuredClone(board),
      ...markers("board"),
      partner: { ...board.partner, ...markers("partner") },
      bets: board.bets.map((bet) => ({
        ...bet,
        ...markers(`bet-${bet.key}`),
        legs: bet.legs?.map((leg) => ({ ...leg, ...markers(`leg-${bet.key}`) })),
      })),
      mine: Object.fromEntries(Object.entries(board.mine).map(([key, placement]) => [key, { ...placement, ...markers("mine") }])),
      today: { ...board.today, ...markers("today") },
    };
    const fetchMock = successfulFetch(payload);
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(200);
    expectPrivateNoStore(response);
    expect(await response.clone().json()).toEqual(board);
    await expectMarkersRemoved(response, payload);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.href).toBe("https://backend.example.test/data");
    expect(url.search).toBe("");
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ Authorization: `Bearer ${apiKey}`, "X-Request-ID": expect.any(String) });
    expect(init.headers["X-Request-ID"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(init.headers.Cookie).toBeUndefined();
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("strips markers throughout record scopes, days, rows, offered bets, and ledger entries", async () => {
    const sanitized = recordWithRow();
    const row = sanitized.rows[0]!;
    const payload = {
      ...structuredClone(sanitized),
      ...markers("record"),
      summary: {
        ...sanitized.summary,
        ...markers("summary"),
        today: {
          ...sanitized.summary.today,
          ...markers("scope"),
          placed: { ...bucket, ...markers("bucket") },
          byLeague: { nba: { placed: { ...bucket, ...markers("league-bucket") }, ...markers("league") } },
        },
        counts: { ...sanitized.summary.counts, ...markers("counts") },
      },
      days: sanitized.days.map((day) => ({ ...day, ...markers("day"), placed: { ...day.placed, ...markers("day-bucket") } })),
      rows: [{
        ...row,
        ...markers("row"),
        offered: { ...row.offered, ...markers("offered") },
        placed: { ...row.placed, ...markers("placed") },
      }],
    };
    vi.stubGlobal("fetch", successfulFetch(payload));

    const response = await proxyBackendRequest("/record");
    expect(response.status).toBe(200);
    expectPrivateNoStore(response);
    expect(await response.clone().json()).toEqual(sanitized);
    await expectMarkersRemoved(response, payload);
  });

  it("strips private and unknown status fields without removing the allowed ntfy-independent status values", async () => {
    const payload = { ...status, ...markers("status") };
    vi.stubGlobal("fetch", successfulFetch(payload));

    const response = await proxyBackendRequest("/status");
    expect(response.status).toBe(200);
    expectPrivateNoStore(response);
    expect(await response.clone().json()).toEqual(status);
    await expectMarkersRemoved(response, payload);
  });

  it("keeps valid bets, counts malformed items, and exposes only safe diagnostics", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const validBet = board.bets[0]!;
    const malformedBet = {
      ...board.bets[1]!,
      key: 42,
      private: "private-malformed-bet-marker",
    };
    const payload = { ...board, bets: [validBet, malformedBet] };
    vi.stubGlobal("fetch", successfulFetch(payload));

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(200);
    expectPrivateNoStore(response);
    expect(await response.clone().json()).toEqual({
      ...board,
      bets: [validBet],
      invalidBetCount: 1,
    });
    const responseBody = await response.clone().text();
    await expectMarkersRemoved(response, payload);
    expect(responseBody).not.toContain("invalidBetIssues");
    expect(errorSpy).toHaveBeenCalledWith("bets[].key: invalid_type (expected string, received number)");
    expect(errorSpy.mock.calls.flat().join("\n")).not.toContain("private-malformed-bet-marker");
  });

  it("returns a board with an exact count when no bets are valid", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", successfulFetch({ ...board, bets: [{ ...board.bets[0]!, key: null }] }));

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ...board, bets: [], invalidBetCount: 1 });
    expect(errorSpy).toHaveBeenCalledWith("bets[].key: invalid_type (expected string, received null)");
  });

  it("keeps top-level board schema failures as a generic 502", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const payload = { ...board };
    delete (payload as Partial<typeof board>).partner;
    vi.stubGlobal("fetch", successfulFetch(payload));

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Backend returned invalid data." });
    expectPrivateNoStore(response);
    expect(errorSpy).toHaveBeenCalledWith("partner: invalid_type (expected object, received undefined)");
  });

  it("allows localhost HTTP only in the exact development environment", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BACKEND_API_URL", "http://127.0.0.1:8000/");
    const fetchMock = successfulFetch(status);
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/status");
    expect(response.status).toBe(200);
    expect(getServerSession).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0].pathname).toBe("/status");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${apiKey}`);
  });

  it.each(["test", "production"])("does not enable the development bypass in %s", async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.mocked(getServerSession).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty production key", "https://backend.example.test", ""],
    ["an invalid URL", "not a URL", apiKey],
    ["production HTTP", "http://backend.example.test", apiKey],
    ["development HTTP on a remote host", "http://backend.example.test", apiKey],
  ])("fails closed for %s", async (_label, url, key) => {
    vi.stubEnv("BACKEND_API_URL", url);
    vi.stubEnv("BACKEND_API_KEY", key);
    if (url === "http://backend.example.test" && _label === "development HTTP on a remote host") vi.stubEnv("NODE_ENV", "development");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Backend is not configured correctly." });
    expectPrivateNoStore(response);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a path outside the fixed allowlist without calling Python", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await proxyBackendRequest("/private" as never);
    expect(response.status).toBe(502);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 500])("maps backend %s to a generic 502 without its response body", async (backendStatus) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("private-backend-error-marker", { status: backendStatus }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Backend request failed." });
    expectPrivateNoStore(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps a timeout to a generic 504 and never retries", async () => {
    const timeout = new Error("timeout");
    timeout.name = "TimeoutError";
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRequest("/record");
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ error: "Backend request timed out." });
    expectPrivateNoStore(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps malformed JSON and schema failures to generic 502 responses", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("{malformed", { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(Response.json({ ok: true, private: "schema-error-marker" }));
    vi.stubGlobal("fetch", fetchMock);

    const malformed = await proxyBackendRequest("/data");
    const invalid = await proxyBackendRequest("/status");
    expect(malformed.status).toBe(502);
    expect(await malformed.json()).toEqual({ error: "Backend returned invalid data." });
    expect(invalid.status).toBe(502);
    expect(await invalid.json()).toEqual({ error: "Backend returned invalid data." });
    expectPrivateNoStore(malformed);
    expectPrivateNoStore(invalid);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const logLines = errorSpy.mock.calls.map(([line]) => line);
    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.length).toBeLessThanOrEqual(20);
    expect(logLines).toContain("initialized: invalid_type (expected boolean, received undefined)");
    for (const line of logLines) {
      expect(typeof line).toBe("string");
      expect(line).not.toMatch(/[\r\n]/);
    }
    const logText = logLines.join("\n");
    expect(logText).not.toContain("schema-error-marker");
    expect(logText).not.toContain(apiKey);
  });

  it("maps connection failures to a generic 502 without exposing exception details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private-connection-details")));
    const response = await proxyBackendRequest("/data");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Could not connect to the backend." });
    expectPrivateNoStore(response);
  });
});
