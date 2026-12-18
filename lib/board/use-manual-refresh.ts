"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, getStatus, requestManualRefresh } from "./api";
import type { StatusData } from "./types";

export interface ManualRefreshNotice {
  text: string;
  sessionExpired: boolean;
  fading: boolean;
}

interface ManualRefreshOptions {
  onRefresh: () => void;
  recordSelected: boolean;
  onRecordRefresh: () => void;
}

function countdownText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function useManualRefresh(options: ManualRefreshOptions) {
  const [refreshing, setRefreshing] = useState(false);
  const [retrySeconds, setRetrySeconds] = useState<number | null>(null);
  const [notice, setNotice] = useState<ManualRefreshNotice | null>(null);
  const latest = useRef(options);
  latest.current = options;

  const mounted = useRef(true);
  const inFlight = useRef(false);
  const cooldown = useRef<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const pollTimer = useRef<number | undefined>(undefined);
  const watchdogTimer = useRef<number | undefined>(undefined);
  const countdownTimer = useRef<number | undefined>(undefined);
  const fadeTimer = useRef<number | undefined>(undefined);
  const removeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current = false;
      controllerRef.current?.abort();
      for (const timer of [pollTimer, watchdogTimer, countdownTimer, fadeTimer, removeTimer]) {
        if (timer.current !== undefined) window.clearTimeout(timer.current);
      }
    };
  }, []);

  function clearNoticeTimers() {
    if (fadeTimer.current !== undefined) window.clearTimeout(fadeTimer.current);
    if (removeTimer.current !== undefined) window.clearTimeout(removeTimer.current);
    fadeTimer.current = undefined;
    removeTimer.current = undefined;
  }

  function showNotice(text: string, sessionExpired = false) {
    clearNoticeTimers();
    if (!mounted.current) return;
    setNotice({ text, sessionExpired, fading: false });
    fadeTimer.current = window.setTimeout(() => {
      if (mounted.current) setNotice((current) => current ? { ...current, fading: true } : null);
    }, 4_000);
    removeTimer.current = window.setTimeout(() => {
      if (mounted.current) setNotice(null);
    }, 4_200);
  }

  function stopRefreshing() {
    if (pollTimer.current !== undefined) window.clearTimeout(pollTimer.current);
    if (watchdogTimer.current !== undefined) window.clearTimeout(watchdogTimer.current);
    pollTimer.current = undefined;
    watchdogTimer.current = undefined;
    inFlight.current = false;
    controllerRef.current = null;
    if (mounted.current) setRefreshing(false);
  }

  function fail(error: unknown) {
    if (!inFlight.current) return;
    stopRefreshing();
    if (error instanceof ApiError && error.status === 401) {
      showNotice("Your session has expired", true);
    } else {
      showNotice("Couldn’t refresh right now. Try again.");
    }
  }

  function startCooldown(seconds: number) {
    stopRefreshing();
    cooldown.current = seconds;
    if (mounted.current) {
      setRetrySeconds(seconds);
      setNotice({ text: `Updated recently. Try again in ${countdownText(seconds)}`, sessionExpired: false, fading: false });
    }

    const tick = () => {
      const next = Math.max(0, (cooldown.current ?? 0) - 1);
      if (next === 0) {
        cooldown.current = null;
        countdownTimer.current = undefined;
        if (mounted.current) setRetrySeconds(null);
        showNotice("Updated recently. You can refresh again.");
        return;
      }
      cooldown.current = next;
      if (mounted.current) {
        setRetrySeconds(next);
        setNotice({ text: `Updated recently. Try again in ${countdownText(next)}`, sessionExpired: false, fading: false });
      }
      countdownTimer.current = window.setTimeout(tick, 1_000);
    };
    countdownTimer.current = window.setTimeout(tick, 1_000);
  }

  function complete(status: StatusData) {
    stopRefreshing();
    latest.current.onRefresh();
    if (latest.current.recordSelected) latest.current.onRecordRefresh();
    const updated = status.lastOutcome === "source" || status.lastOutcome === "source-empty" || status.lastOutcome === "fallback";
    showNotice(updated ? "Updated" : "Couldn't get new data; showing the last card");
  }

  function poll(baselineAttemptAt: string | null, signal: AbortSignal) {
    const execute = async () => {
      if (!inFlight.current) return;
      try {
        const current = await getStatus(signal);
        if (!inFlight.current) return;
        if (current.lastAttemptAt !== null && current.lastAttemptAt !== baselineAttemptAt && current.collecting !== true) {
          complete(current);
          return;
        }
      } catch (error) {
        fail(error);
        return;
      }
      pollTimer.current = window.setTimeout(execute, 2_000);
    };

    watchdogTimer.current = window.setTimeout(() => {
      if (!inFlight.current) return;
      const activeController = controllerRef.current;
      stopRefreshing();
      activeController?.abort();
      showNotice("Still working; the card will update automatically");
    }, 90_000);
    pollTimer.current = window.setTimeout(execute, 2_000);
  }

  async function start() {
    if (inFlight.current || cooldown.current !== null) return;
    inFlight.current = true;
    clearNoticeTimers();
    setNotice(null);
    setRefreshing(true);
    const controller = new AbortController();
    controllerRef.current = controller;

    const baselineRequest = getStatus(controller.signal);
    latest.current.onRefresh();

    try {
      const baseline = await baselineRequest;
      if (!inFlight.current) return;
      const result = await requestManualRefresh(controller.signal);
      if (!inFlight.current) return;
      if ("retryAfterSeconds" in result) {
        startCooldown(result.retryAfterSeconds);
        return;
      }
      poll(baseline.lastAttemptAt, controller.signal);
    } catch (error) {
      fail(error);
    }
  }

  return {
    onRefresh: start,
    refreshing,
    disabled: refreshing || retrySeconds !== null,
    notice,
  };
}
