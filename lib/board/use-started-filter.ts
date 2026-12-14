"use client";

import { useEffect, useState } from "react";
import type { Bet } from "./types";

const MAX_TIMEOUT_MS = 2_147_483_647;
const START_BUFFER_MS = 1_000;

function startTime(bet: Bet): number | null {
  if (!bet.start) return null;
  const parsed = Date.parse(bet.start);
  return Number.isFinite(parsed) ? parsed : null;
}

export function useStartedFilter(bets: Bet[]): Bet[] {
  const [, setRevision] = useState(0);
  const now = Date.now();
  const visibleBets = bets.filter((bet) => {
    const start = startTime(bet);
    return start === null || start >= now;
  });

  useEffect(() => {
    const refresh = () => setRevision((revision) => revision + 1);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    let nextStart: number | null = null;
    for (const bet of bets) {
      const start = startTime(bet);
      if (start !== null && start >= now && (nextStart === null || start < nextStart)) {
        nextStart = start;
      }
    }
    if (nextStart === null) return;

    const delay = Math.min(
      Math.max(nextStart - Date.now() + START_BUFFER_MS, 0),
      MAX_TIMEOUT_MS,
    );
    const timer = window.setTimeout(() => setRevision((revision) => revision + 1), delay);
    return () => window.clearTimeout(timer);
  }, [bets, now]);

  return visibleBets;
}
