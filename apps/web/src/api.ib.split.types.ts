// Wire shapes of the split blocks of an IB plan (apps/server/src/domain/ib/{split-block,split-views}.ts).

/** The split the owner has to deal with first (`blocked` is `split-<kind>` while it is set, unless the run is paused or a calendar entry blocks it). */
export type IbSplitBlockDto =
  | { kind: 'merge'; ownerOn: string; providerOn: string; ratioNum: number; ratioDen: number }
  | { kind: 'books'; effectiveOn: string; ratioNum: number; ratioDen: number; fault: string }
  | { kind: 'jump'; ratioNum: number; ratioDen: number; lastClose: string; price: string };

/** An answer to a recorded split whose ratio is not the recorded one. */
export interface IbSplitMismatchDto {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
  recordedNum: number;
  recordedDen: number;
}
