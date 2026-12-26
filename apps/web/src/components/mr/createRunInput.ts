// The "New run" request: the typed fields checked and turned into the create input, or the catalog key of the first error.
import { usdOrNull, usdToCents } from '../../api';
import type { CreateRunInput } from '../../api.types';
import { cutLossToPpm, gapToPpm, isPercentText, percentTextToPpm } from '../../gaps';
import { seedCashErrorKey } from '../../viewmodels';
import { brokerAccountIdOf, type BrokerChoice } from '../forms/brokerChoice';
import { seedPoolFigures, type SeedPoolFigures } from './SeedPoolConfirm';
import type { SeedRow } from './CreateRunSeedFields';

export interface CreateRunFields {
  broker: BrokerChoice;
  name: string;
  ticker: string;
  pool: string;
  cost: string;
  bucketCount: string;
  buyGap: string;
  sellGap: string;
  cutLoss: string;
  seedCash: string;
  seedRows: readonly SeedRow[];
}

export type CreateRunRequest =
  | { errorKey: string }
  | { errorKey?: undefined; input: CreateRunInput; figures: SeedPoolFigures | null };

interface Seed {
  cashCents: number;
  buckets: { shares: number; buyPrice: string; filledOn: string }[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_RE = /^[A-Za-z.]{1,10}$/;

function seedOf(seedRows: readonly SeedRow[], seedCash: string): { errorKey?: undefined; seed?: Seed } | { errorKey: string } {
  const rows = seedRows.filter((r) => r.shares !== '' || r.buyPrice !== '' || r.filledOn !== '');
  if (rows.length === 0 && seedCash.trim() === '') return {};
  const buckets: Seed['buckets'] = [];
  for (const r of rows) {
    const shares = Number(r.shares);
    if (!Number.isInteger(shares) || shares <= 0) return { errorKey: 'manualInvalidQty' };
    const price = usdOrNull(r.buyPrice);
    if (price === null) return { errorKey: 'manualInvalidPrice' };
    if (!DATE_RE.test(r.filledOn)) return { errorKey: 'manualInvalidDate' };
    buckets.push({ shares, buyPrice: price, filledOn: r.filledOn });
  }
  // Typed-but-unparsable cash is always invalid (even with no rows);
  // cash is required whenever seed rows exist (even 0).
  const cashCents = usdToCents(seedCash);
  const cashErr = seedCashErrorKey(rows, cashCents, seedCash.trim() !== '');
  if (cashErr !== null) return { errorKey: cashErr };
  // Never emit a seed without cashCents: the server requires it. With no
  // rows and no parsable cash there is no seed at all.
  if (rows.length > 0 || cashCents !== null) return { seed: { cashCents: cashCents!, buckets } };
  return {};
}

export function buildCreateRun(f: CreateRunFields): CreateRunRequest {
  const brokerAccountId = brokerAccountIdOf(f.broker);
  if (brokerAccountId === 'missing') return { errorKey: 'broker.field.required' };
  const ticker = f.ticker.trim();
  if (!TICKER_RE.test(ticker)) return { errorKey: 'runInvalidTicker' };
  const poolCents = usdToCents(f.pool);
  if (poolCents === null || poolCents <= 0) return { errorKey: 'runInvalidPool' };
  if (!isPercentText(f.cost.trim(), 3)) return { errorKey: 'runInvalidCostPpm' };
  let bucketCount: number | undefined;
  if (f.bucketCount.trim() !== '') {
    bucketCount = Number(f.bucketCount);
    if (!Number.isInteger(bucketCount) || bucketCount < 2 || bucketCount > 20) return { errorKey: 'runInvalidBucketCount' };
  }
  const made = seedOf(f.seedRows, f.seedCash);
  if (made.errorKey !== undefined) return { errorKey: made.errorKey };
  const seed = made.seed;
  const input: CreateRunInput = {
    name: f.name.trim() === '' ? ticker.toUpperCase() : f.name.trim(),
    ticker: ticker.toUpperCase(),
    costPpm: percentTextToPpm(f.cost.trim(), 3),
    poolCents,
    bucketCount,
    buyGapPpm: gapToPpm(f.buyGap),
    sellGapPpm: gapToPpm(f.sellGap),
    cutLossPpm: cutLossToPpm(f.cutLoss),
    seed,
    brokerAccountId,
  };
  const figures = seed ? seedPoolFigures(seed, poolCents) : null;
  if (figures && figures.poolCents <= 0) return { errorKey: 'seedPoolInvalid' };
  return { input, figures };
}
