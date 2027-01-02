// Wire shapes of the split blocks of an IB plan (apps/server/src/domain/ib/{split-block,split-views}.ts).

/** The split the owner has to deal with first (`blocked` is `split-<kind>` while it is set, unless the run is paused or a calendar entry blocks it). */
export type IbSplitBlockDto =
  | { kind: 'merge'; ownerOn: string; providerOn: string; ratioNum: number; ratioDen: number }
  | { kind: 'books'; effectiveOn: string; ratioNum: number; ratioDen: number; fault: string }
  | { kind: 'jump'; effectiveOn?: string; ratioNum: number; ratioDen: number; lastClose: string; price: string }
  | { kind: 'price-old-terms'; effectiveOn: string; ratioNum: number; ratioDen: number; lastClose: string; price: string };

/** An answer to a recorded split whose ratio is not the recorded one. */
export interface IbSplitMismatchDto {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
  recordedNum: number;
  recordedDen: number;
}

/** The body of an entry of a split by hand; `replaceAnswer` is the id of the answer the day has already, which the entry then replaces. */
export interface IbSplitEntry {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
  note?: string;
  replaceAnswer?: number;
}

/** The run's earlier answer to the day of an entry, as the 409 `ib-split-answer-exists` names it (prices are decimal strings). */
export interface IbSplitAnswerDto {
  id: number;
  kind: 'split' | 'manual' | 'none';
  effectiveOn: string;
  ratioNum: number | null;
  ratioDen: number | null;
  shares: number | null;
  avgPrice: string | null;
  amountCents: number | null;
}
