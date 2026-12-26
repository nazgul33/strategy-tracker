// Request bodies of the mean-reversion run and fill routes.

export interface CreateRunInput {
  name: string;
  ticker: string;
  costPpm: number; // integer ppm ≥ 0
  buyGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  sellGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  cutLossPpm?: number; // integer ppm, multiple of 1_000, 0–500_000; omitted → server default 0 (off)
  poolCents: number; // integer cents > 0
  bucketCount?: number; // omitted → server default (10)
  seed?: { cashCents?: number; buckets?: { shares: number; buyPrice: string; filledOn: string }[] };
  brokerAccountId?: number; // the stored broker account the run trades on; omitted → mPOP (screenshots)
}

/** What a buy's bucket choice was when it was made: 'start' (an empty bucket) or 'add' (to a held one). A changed bucket is refused 409 `bucket-changed`. */
export type BucketIntent = 'start' | 'add';

/** Body of POST /mr/runs/:id/fills — USD strings; the ticker is the run's own, server-stamped. */
export interface ManualFillInput {
  side: 'buy' | 'sell';
  shares: number;
  price: string; // "12.34"
  fee?: string; // "0.50" or omitted
  filledOn: string; // YYYY-MM-DD
  bucketIdx?: number; // the 0-based bucket a buy is added to or starts, or a sell closes; omitted = automatic
  bucketIntent?: BucketIntent; // a buy's choice only; omitted = no check
}

/** Body of POST /mr/runs/:id/fills/move: the ticked fills of one bucket and the 0-based bucket they go to. */
export interface MoveFillsInput {
  fillIds: number[];
  toBucket: number;
}

/** Answer of POST /mr/runs/:id/fills/move; `deltaCents` is the cash adjustment the move booked (0 for none). */
export interface MoveFillsResult {
  ok: true;
  moved: number;
  deltaCents: number;
}
