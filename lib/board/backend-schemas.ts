import { z } from "zod";

const league = z.string();
const betKind = z.string();
const nullableString = z.string().nullish().transform((value) => value ?? null);
const nullableNumber = z.number().nullish().transform((value) => value ?? null);
const betResult = z.string().nullish().transform((value) => value ?? null);
const line = z.union([z.number(), z.string()]).nullish().transform((value) => value ?? null);

const summaryBucket = z.object({
  n: z.number(),
  w: z.number(),
  l: z.number(),
  p: z.number(),
  open: z.number(),
  openUsd: z.number(),
  staked: z.number(),
  pnl: z.number(),
  roi: nullableNumber,
}).strip();

const placement = z.object({
  status: z.string(),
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
  score: nullableString,
  pnl: nullableNumber,
  locked: z.boolean(),
}).strip();

const ledgerPlacement = placement.extend({ locked: z.boolean().optional() }).strip();

const betLeg = z.object({
  side: nullableString,
  price: nullableNumber,
  ga: nullableString,
  gb: nullableString,
  market: nullableString,
  start: nullableString,
}).strip();

export const betResponseSchema = z.object({
  key: z.string(),
  kind: betKind.nullish().transform((value) => value ?? null),
  league: league.nullish().transform((value) => value ?? null),
  book: nullableString,
  eventId: nullableString,
  start: nullableString,
  ga: nullableString,
  gb: nullableString,
  fdName: nullableString,
  market: nullableString,
  side: nullableString,
  line,
  price: nullableNumber,
  stake: nullableNumber,
  app: nullableString,
  web: nullableString,
  slipIds: z.array(z.union([z.number(), z.string()])).nullish(),
  armed: z.boolean(),
  why: z.string().nullish(),
  note: nullableString,
  legs: z.array(betLeg).nullish(),
}).strip();

const bets = z.array(z.unknown()).transform((items) => {
  const validBets: z.infer<typeof betResponseSchema>[] = [];
  const invalidBetIssues: z.core.$ZodIssue[] = [];

  items.forEach((item, index) => {
    const parsed = betResponseSchema.safeParse(item);
    if (parsed.success) {
      validBets.push(parsed.data);
    } else {
      invalidBetIssues.push(...parsed.error.issues.map((issue) => ({
        ...issue,
        path: ["bets", index, ...issue.path],
      })));
    }
  });

  return {
    bets: validBets,
    invalidBetCount: items.length - validBets.length,
    invalidBetIssues,
  };
});

const addAll = z.object({
  n: z.number(),
  app: z.string(),
  web: nullableString,
}).strip().nullish().transform((value) => value ?? null);

export const boardResponseSchema = z.object({
  ok: z.boolean(),
  bets,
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
  addAll,
  alerts: z.string(),
  alertsNote: nullableString,
}).strip().transform(({ bets: validatedBets, ...board }) => ({ ...board, ...validatedBets }));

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
  side: nullableString,
  price: nullableNumber,
  stake: nullableNumber,
  at: nullableString,
}).strip();

const recordRow = z.object({
  key: z.string(),
  start: nullableString,
  eventId: nullableString,
  kind: betKind.nullish().transform((value) => value ?? null),
  match: nullableString,
  market: nullableString,
  book: nullableString,
  league: league.nullish().transform((value) => value ?? null),
  status: z.string(),
  offered,
  placed: ledgerPlacement.nullish().transform((value) => value ?? null),
  skipped: ledgerPlacement.nullish().transform((value) => value ?? null),
  result: betResult,
  score: nullableString,
  pnl: nullableNumber,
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
  snapshotOrigin: z.enum(["source", "fallback", "legacy"]).nullish().transform((value) => value ?? null),
  lastAttemptAt: nullableString,
  lastOutcome: z.enum(["source", "source-empty", "fallback", "failed"]).nullish().transform((value) => value ?? null),
  lastError: z.enum([
    "no-source",
    "source-unreachable",
    "source-refused",
    "source-malformed",
    "fallback-empty",
    "fallback-error",
    "fallback-malformed",
    "internal-error",
  ]).nullish().transform((value) => value ?? null),
  consecutiveFailures: z.number(),
  interval: z.enum(["minute", "hour"]),
  intervalSeconds: z.number(),
  nextAttemptAt: nullableString,
  collecting: z.boolean().optional(),
}).strip();
