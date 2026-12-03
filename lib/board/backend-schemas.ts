import { z } from "zod";

const league = z.enum(["nba", "nfl", "fifa"]);
const betKind = z.enum(["single", "parlay"]);
const betResult = z.enum(["win", "loss", "push"]).nullable();
const line = z.union([z.number(), z.string()]).nullable();

const summaryBucket = z.object({
  n: z.number(),
  w: z.number(),
  l: z.number(),
  p: z.number(),
  open: z.number(),
  openUsd: z.number(),
  staked: z.number(),
  pnl: z.number(),
  roi: z.number().nullable(),
}).strip();

const placement = z.object({
  status: z.enum(["placed", "skipped"]),
  key: z.string(),
  pick: z.string(),
  market: z.string(),
  kind: betKind,
  book: z.string(),
  league,
  match: z.string(),
  start: z.string(),
  price: z.number(),
  stake: z.number(),
  limited: z.boolean(),
  line,
  at: z.string(),
  result: betResult,
  score: z.string().nullable(),
  pnl: z.number().nullable(),
  locked: z.boolean(),
}).strip();

const ledgerPlacement = placement.extend({ locked: z.boolean().optional() }).strip();

const betLeg = z.object({
  side: z.string(),
  price: z.number(),
  ga: z.string(),
  gb: z.string(),
  market: z.string(),
  start: z.string(),
}).strip();

const bet = z.object({
  key: z.string(),
  kind: betKind,
  league,
  book: z.string(),
  eventId: z.string().nullable(),
  start: z.string(),
  ga: z.string(),
  gb: z.string(),
  fdName: z.string().nullable(),
  market: z.string(),
  side: z.string(),
  line,
  price: z.number(),
  stake: z.number(),
  app: z.string().nullable(),
  web: z.string().nullable(),
  armed: z.boolean(),
  note: z.string().nullable(),
  legs: z.array(betLeg).optional(),
}).strip();

export const boardResponseSchema = z.object({
  ok: z.boolean(),
  bets: z.array(bet),
  mine: z.record(z.string(), placement),
  partner: z.object({
    id: z.string(),
    name: z.string(),
    bankroll: z.number(),
    cap: z.number(),
    nflBankroll: z.number(),
    fifaBankroll: z.number(),
    state: z.string(),
  }).strip(),
  title: z.string(),
  checkedAt: z.string(),
  today: summaryBucket,
  split: z.boolean(),
  live: z.boolean(),
  addAll: z.object({
    n: z.number(),
    app: z.string(),
    web: z.string(),
  }).strip().nullable(),
  alerts: z.string(),
  alertsNote: z.string().nullable(),
}).strip();

const scope = z.object({
  placed: summaryBucket,
  byLeague: z.record(z.string(), z.object({ placed: summaryBucket }).strip()),
}).strip();

const recordSummary = z.object({
  today: scope,
  week: scope,
  all: scope,
  counts: z.object({
    placed: z.number(),
    skipped: z.number(),
    missed: z.number(),
    open: z.number(),
  }).strip(),
}).strip();

const offered = z.object({
  side: z.string().nullable(),
  price: z.number().nullable(),
  stake: z.number().nullable(),
  at: z.string().nullable(),
}).strip();

const recordRow = z.object({
  key: z.string(),
  start: z.string().nullable(),
  eventId: z.string().nullable(),
  kind: betKind.nullable(),
  match: z.string().nullable(),
  market: z.string().nullable(),
  book: z.string().nullable(),
  league: league.nullable(),
  status: z.enum(["placed", "skipped", "missed", "open"]),
  offered,
  placed: ledgerPlacement.nullable(),
  skipped: ledgerPlacement.nullable(),
  result: betResult,
  score: z.string().nullable(),
  pnl: z.number().nullable(),
  late: z.boolean(),
}).strip();

export const recordResponseSchema = z.object({
  ok: z.boolean(),
  summary: recordSummary,
  days: z.array(z.object({ day: z.string(), placed: summaryBucket }).strip()),
  rows: z.array(recordRow),
}).strip();

export const statusResponseSchema = z.object({
  ok: z.boolean(),
  initialized: z.boolean(),
  snapshotOrigin: z.enum(["source", "fallback", "legacy"]).nullable(),
  lastAttemptAt: z.string().nullable(),
  lastOutcome: z.enum(["source", "source-empty", "fallback", "failed"]).nullable(),
  lastError: z.enum([
    "no-source",
    "source-unreachable",
    "source-refused",
    "source-malformed",
    "fallback-empty",
    "fallback-error",
    "fallback-malformed",
    "internal-error",
  ]).nullable(),
  consecutiveFailures: z.number(),
  interval: z.enum(["minute", "hour"]),
  intervalSeconds: z.number(),
  nextAttemptAt: z.string().nullable(),
}).strip();
