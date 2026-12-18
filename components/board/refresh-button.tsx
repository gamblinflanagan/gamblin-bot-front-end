"use client";

import { cn } from "cn";
import { Button } from "@/components/ui/button";
import type { ManualRefreshNotice } from "@/lib/board/use-manual-refresh";
import { boardClasses } from "./board-styles";

interface RefreshButtonProps {
  onRefresh: () => void;
  refreshing: boolean;
  disabled: boolean;
  notice: ManualRefreshNotice | null;
}

export function RefreshButton({ onRefresh, refreshing, disabled, notice }: RefreshButtonProps) {
  return (
    <>
      <Button type="button" className={cn(boardClasses.smallButton, "ml-auto")} disabled={disabled} onClick={onRefresh}>
        {refreshing ? "Refreshing…" : "Refresh"}
      </Button>
      <span
        aria-atomic="true"
        aria-live="polite"
        className={cn(
          "text-right text-[12.5px] text-board-muted transition-opacity duration-200",
          notice && "basis-full",
          notice?.fading ? "opacity-0" : "opacity-100",
        )}
      >
        {notice && (
          <>
            {notice.text}
            {notice.sessionExpired && <>. <a className={cn("rounded-[4px] font-semibold underline underline-offset-2", boardClasses.focusRing)} href="/login">Log in</a></>}
          </>
        )}
      </span>
    </>
  );
}
