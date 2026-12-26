// The body of a waiting row's edit and the shape of a held bucket; api.types.ts re-exports them.

/** The body of `PUT /api/mr/pending/:id`: `price` and `fee` are dollar strings ("12.34"); a null fee is the automatic fee at booking. */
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
