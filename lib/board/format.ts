import type { Partner, SummaryBucket } from "./types";

export const EMPTY_BUCKET: SummaryBucket = {
  n: 0,
  w: 0,
  l: 0,
  p: 0,
  open: 0,
  openUsd: 0,
  staked: 0,
  pnl: 0,
  roi: null,
};

export function american(price: number | null | undefined): string {
  if (price == null) return "?";
  const value = Number(price);
  if (!Number.isFinite(value)) return "?";
  return value > 0 ? `+${value}` : String(value);
}

export function usd(value: number, cents = false): string {
  const amount = Number(value || 0);
  const formatted = Math.abs(amount)
    .toFixed(cents ? 2 : 0)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount < 0 ? "-$" : "$"}${formatted}`;
}

export function signed(value: number): string {
  const amount = Number(value || 0);
  return `${amount > 0 ? "+" : ""}${usd(amount, true)}`;
}

export function time(iso: string | null | undefined): string {
  if (!iso) return "?";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "?";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function minutesUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  return Number.isFinite(minutes) ? minutes : null;
}

export function totalBankroll(partner: Partner): number {
  return Number(partner.bankroll || 0) + Number(partner.fifaBankroll || 0) + Number(partner.nflBankroll || 0);
}

export function leagueShare(league: string | null | undefined, partner: Partner): number {
  const total = totalBankroll(partner);
  if (total <= 0) return 0;
  if (league === "fifa") return Number(partner.fifaBankroll || 0) / total;
  if (league === "nfl") return Number(partner.nflBankroll || 0) / total;
  if (league != null && league !== "nba") return 0;
  return Number(partner.bankroll || 0) / total;
}

export function stakeScale(league: string | null | undefined, partner: Partner, bankroll: string): number {
  if (league != null && !["nba", "nfl", "fifa"].includes(league)) return 1;
  const total = totalBankroll(partner);
  const mine = Number(bankroll);
  if (!total || !mine || mine <= 0) return 1;
  return (mine / total) * leagueShare(league, partner);
}

export function roundStake(value: number): number {
  return Math.round(value / 5) * 5;
}

export function scaledStake(stake: number | null | undefined, factor: number): number {
  const scaled = (Number(stake) || 0) * factor;
  if (factor === 1) return Math.round(scaled * 100) / 100;
  return roundStake(scaled);
}
