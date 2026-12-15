// The pending-fill DTOs of `GET /api/pending` and the body of a waiting row's edit; api.types.ts re-exports them.

/** The body of `PUT /api/pending/:id`: `price` and `fee` are dollar strings ("12.34"); a null fee is the automatic fee at booking. */
export interface PendingEditInput {
  side: 'buy' | 'sell';
  shares: number;
  price: string;
  fee: string | null;
  filledOn: string;
}

/**
 * A non-empty bucket a fill can be booked to. The rest says which bucket it is (prices are myriadths as strings):
 * absent where the list is built from the run's own state without it, null where there is nothing to show.
 */
export interface HeldBucketDto {
  index: number;
  shares: number;
  buyPrice?: string | null;
  boughtOn?: string | null;
  /** The target and stop planned for it on the fill's day (a sell row only). */
  target?: string | null;
  stop?: string | null;
  /** The order the screenshot showed is this bucket's (a sell row only). */
  matchesOrder?: boolean;
}

export interface PendingFillDto {
  id: number;
  runId: number;
  captureId: number | null;
  bucketIdx: number | null;
  side: string;
  ticker: string;
  shares: number;
  price: string; // myriadths as string
  fee: number | null; // cents
  filledOn: string;
  status: string;
  createdAt: string;
  /** A screenshot is still stored for this row (it is shown beside the row). */
  hasImage: boolean;
  /** The run's cost in ppm: the fee the server derives when none is supplied is `feeCents(price, shares, costPpm)`. */
  costPpm: number;
  /** The row's run is closed: the server refuses to confirm it (409 `run-closed`), so only Reject is offered. Absent counts as open. */
  runClosed?: boolean;
  /** The row's own run's non-empty buckets; the choices a confirmed sell can be booked to. */
  heldBuckets: HeldBucketDto[];
  /** The held buckets a confirmed buy can be added to (not force-sell, not partly sold). */
  mergeableBuckets: HeldBucketDto[];
  /** The 0-based indexes of the run's empty buckets, ascending: the ones a confirmed buy can start. Absent counts as none. */
  emptyBuckets?: number[];
  /** What vision read. `null` = the row predates the snapshot; a null field = vision missed it. */
  detected: DetectedDto | null;
  /** The row differs from what was read (the server's one "edited" rule); false for a row with no read. The page does not use it yet. */
  edited?: boolean;
  /** A dry run says this sell could belong to several buckets right now; never true for a buy. */
  needsBucket?: boolean;
  /** The server's New York date (`YYYY-MM-DD`); the only clock a fill date is compared against. */
  today?: string;
}

/**
 * A frozen snapshot of the fields vision read; `price` is myriadths as string, `fee` cents.
 * The order fields are what the broker screen said about the order (a stop-market reads `'0'`).
 */
export interface DetectedDto {
  side: string | null;
  shares: number | null;
  price: string | null;
  filledOn: string | null;
  fee: number | null;
  orderType?: string | null;
  orderPrice?: string | null;
  orderedShares?: number | null;
}
