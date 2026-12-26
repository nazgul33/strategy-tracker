import { parseUsd } from '@st/core/money';
import type { BucketDto, ClosedBucketDto, HeldBucketDto, RunStatus } from './api';

/**
 * Presentation logic worth unit testing: bucket cells, badge tones, form
 * validation. Display-only math on *already booked* values — realized P&L
 * itself comes from the server (`progressView.realizedCents`), never here.
 */

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export const RUN_STATUSES: RunStatus[] = ['active', 'paused', 'closed'];

// "buy_loc" → `${prefix}BuyLoc` — catalog keys for wire-level enum values.
export function enumLabelKey(prefix: string, value: string): string {
  const camel = value.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase());
  return prefix + camel[0].toUpperCase() + camel.slice(1);
}

// "no-bucket" + "orderReason" → "orderReasonNoBucket"; "force-age" + "historyReason" → "historyReasonForceAge"
export function reasonKey(prefix: string, reason: string): string {
  return enumLabelKey(prefix, reason);
}

// The four operator-chosen cancel reasons, in display order. Mirror of
// `CANCEL_REASONS` in apps/server/src/domain/mr/booking.ts — the server validates
// against its copy and answers 400 `invalid-reason` for anything else.
export const CANCEL_REASONS = ['broker-filled', 'strategy-change', 'stale-price', 'other'] as const;

/**
 * Reason-cell text for the orders table. Exactly three branches, and status is
 * NOT consulted: a `cancelReason` wins via the `cancelReason*` labels, else a
 * `skipReason` keeps its historical `orderReason*` label (so a legacy
 * `cancelled` row renders byte-identically to before), else ''. The caller
 * renders '' as the em dash.
 */
export function orderReasonText(
  o: { status: string; skipReason: string | null; cancelReason: string | null },
  t: (key: string) => string,
): string {
  if (o.cancelReason) return t(reasonKey('cancelReason', o.cancelReason));
  if (o.skipReason) return t(reasonKey('orderReason', o.skipReason));
  return '';
}

export function isRunStatus(value: string): value is RunStatus {
  return (RUN_STATUSES as string[]).includes(value);
}

/** Lifecycle transitions the web can send for a run; `closed` is terminal. */
export type RunAction = 'pause' | 'resume' | 'close';

export function runActions(status: RunStatus): RunAction[] {
  if (status === 'active') return ['pause', 'close'];
  if (status === 'paused') return ['resume', 'close'];
  return [];
}

/** Selected run ids grouped by the bulk transitions they can all take. */
export interface BulkPlan {
  pause: number[];
  resume: number[];
  close: number[];
}

export function bulkPlan(rows: readonly { id: number; status: RunStatus }[]): BulkPlan {
  const plan: BulkPlan = { pause: [], resume: [], close: [] };
  for (const row of rows) {
    if (row.status === 'active') plan.pause.push(row.id);
    if (row.status === 'paused') plan.resume.push(row.id);
    if (row.status !== 'closed') plan.close.push(row.id);
  }
  return plan;
}

export function runStatusTone(status: RunStatus): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'paused') return 'warning';
  if (status === 'closed') return 'info';
  return 'neutral';
}

export function orderKindTone(kind: string): BadgeTone {
  if (kind === 'buy_loc') return 'info';
  if (kind === 'sell_loc') return 'primary';
  if (kind === 'market_sell') return 'danger';
  if (kind === 'stop_sell') return 'warning';
  return 'neutral';
}

// `cancelled` is grouped with `skipped`/`stale`: an order the broker accepted
// and then called off is just as inert — it never held money.
export function orderStatusTone(status: string): BadgeTone {
  if (status === 'open') return 'primary';
  if (status === 'filled') return 'success';
  if (status === 'skipped' || status === 'stale' || status === 'cancelled') return 'neutral';
  return 'warning';
}

/** A typed fill is a warning and a seed is information; a screenshot's fill and a broker account's (`capture`, `broker`) were read by a machine. */
export function fillSourceTone(source: string): BadgeTone {
  if (source === 'manual') return 'warning';
  if (source === 'seed') return 'info';
  return 'success';
}

/** Money sign tone for P&L numbers (cents are integers, never floats). */
export type PnlTone = 'positive' | 'negative' | 'neutral';

export function toneFor(cents: number | null | undefined): PnlTone {
  if (cents === null || cents === undefined || !Number.isFinite(cents) || cents === 0) return 'neutral';
  return cents > 0 ? 'positive' : 'negative';
}

export function pnlBadgeTone(tone: PnlTone): BadgeTone {
  if (tone === 'positive') return 'success';
  if (tone === 'negative') return 'danger';
  return 'neutral';
}

/** USD *decimal text* ("349.99") → cents (rounded half-up), or null on bad input. */
export function priceToCents(priceUsd: string | null | undefined): number | null {
  if (!priceUsd) return null;
  try {
    const myriadths = parseUsd(priceUsd);
    return Number((myriadths + 50n) / 100n);
  } catch {
    return null;
  }
}

/** Myriadths wire string ("3499900") → USD decimal text ("349.99"); null on bad input. */
export function myriadthsToUsdText(raw: string | null | undefined): string | null {
  if (!raw || !/^\d{1,15}$/.test(raw)) return null;
  const v = BigInt(raw);
  return `${v / 10000n}.${(v % 10000n).toString().padStart(4, '0')}`;
}

/** USD decimal text × shares → cents, half-up. Returns `null` on bad input. */
export function notionalCents(priceUsd: string, shares: number): number | null {
  if (!Number.isInteger(shares) || shares <= 0) return null;
  try {
    const value = parseUsd(priceUsd);
    return Number((value * BigInt(shares) + 50n) / 100n);
  } catch {
    return null;
  }
}

/** A bucket card: empty slots are rendered too, so the grid shows capacity. */
export interface BucketCell {
  index: number;
  filled: boolean;
  state: 'empty' | 'held' | 'force_sell';
  shares: number;
  buyPrice: string | null;
  buyFeeCents: number | null;
  notionalCents: number | null;
  ageDays: number | null;
  forceSell: boolean;
}

/** Buckets a sell can be booked to (held or force-sell), in index order, each with its buy price and date. */
export function heldBucketsOf(buckets: BucketDto[]): HeldBucketDto[] {
  return buckets
    .filter((b) => b.state !== 'empty')
    .map((b) => ({ index: b.index, shares: b.shares, buyPrice: b.buyPrice, boughtOn: b.filledOn }))
    .sort((a, b) => a.index - b.index);
}

/**
 * Buckets a manual buy can be added to, in index order: held, not force-sell and not partly sold (no closed tranche
 * opened on the bucket's current fill day), as the server's `isMergeableBucket` has it.
 */
export function mergeableBucketsOf(buckets: BucketDto[], closed: ClosedBucketDto[]): HeldBucketDto[] {
  return heldBucketsOf(
    buckets.filter((b) => b.state === 'held' && !closed.some((c) => c.index === b.index && c.openedOn === b.filledOn)),
  );
}

/** Indexes of the empty buckets a manual buy can start, ascending. */
export function emptyBucketsOf(buckets: BucketDto[]): number[] {
  return buckets
    .filter((b) => b.state === 'empty')
    .map((b) => b.index)
    .sort((a, b) => a - b);
}

export function bucketCells(
  buckets: BucketDto[],
  ages: Record<string, number>,
  bucketCount: number,
  maxAgeDays: number,
): BucketCell[] {
  const cells: BucketCell[] = [];
  for (let index = 0; index < bucketCount; index += 1) {
    const bucket = buckets[index];
    const filled = Boolean(bucket && bucket.shares > 0);
    const rawAge = ages[String(index)];
    const ageDays = filled && typeof rawAge === 'number' ? rawAge : null;
    // Wire prices are myriadths strings; `notionalCents` takes USD decimal text.
    const notional =
      filled && bucket?.buyPrice ? notionalCents(myriadthsToUsdText(bucket.buyPrice) ?? '', bucket.shares) : null;
    cells.push({
      index,
      filled,
      state: filled ? (bucket.state === 'force_sell' ? 'force_sell' : 'held') : 'empty',
      shares: filled ? bucket.shares : 0,
      buyPrice: filled ? (bucket.buyPrice ?? null) : null,
      buyFeeCents: filled ? (bucket.buyFeeCents ?? null) : null,
      notionalCents: notional,
      ageDays,
      // A held bucket is force-sold once its age (trading days since the buy) passes maxAgeDays, so age == maxAgeDays is the last held day.
      forceSell: ageDays !== null && ageDays >= maxAgeDays,
    });
  }
  return cells;
}

/** Whole days between two ISO dates (0 on bad input). */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Shared-pool top-up: the API's `POST /api/mr/runs/:id/pool` sets an **absolute**
 * amount, so the modal must send current pool + the user's addition. Returns
 * the new total in cents, or `null` when the result is not a positive integer
 * that JSON can carry exactly — a float total would silently change the pool.
 */
export function poolAfterTopUp(poolCents: number, addCents: number): number | null {
  if (!Number.isInteger(poolCents) || !Number.isInteger(addCents)) return null;
  if (addCents <= 0) return null;
  const total = poolCents + addCents;
  if (total <= 0 || !Number.isSafeInteger(total)) return null;
  return total;
}

/**
 * Seed-cash validation for the create-run form. A typed value (non-empty text,
 * `cashTyped`; defaults to "parsed a number") must be a non-negative integer
 * number of cents, or null/NaN from `usdToCents` counts as unparsable →
 * `seedCashInvalid`. When seed rows exist but nothing was typed, the cash
 * total is required → `seedCashRequired`. Otherwise null.
 */
export function seedCashErrorKey(rows: readonly unknown[], cashCents: number | null, cashTyped?: boolean): string | null {
  const typed = cashTyped ?? cashCents !== null;
  if (typed && (cashCents === null || !Number.isInteger(cashCents) || cashCents < 0)) return 'seedCashInvalid';
  if (rows.length > 0 && !typed) return 'seedCashRequired';
  return null;
}
