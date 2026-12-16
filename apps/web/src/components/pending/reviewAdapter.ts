// What a strategy gives the pending review (spec D30): its cells, links and words, and its press. One adapter serves every run of a page, so it
// holds no run of its own: it reads `g.runId` from the group, and `press` is told the run.
import type { ReactNode } from 'react';
import type { BucketPick, TickId } from './pendingTicks';
import type { IbAskWire, PressBodyWire, PressResultWire, RefusedKeyWire, ViewGroupWire, ViewLineWire, ViewSideWire } from './pendingViewTypes';

export interface ReviewAdapter {
  strategy: 'mr' | 'vr' | 'ib';
  /** `vrReview` | `ibReview` | `mrReview`: the test ids of the lines and groups start with it. */
  testIdPrefix: string;
  /** The ticker in a group's head; absent or null leaves it out (a page of one ticker). */
  ticker?(g: ViewGroupWire): string | null;
  /**
   * The strategy's own cells under a left row: its tags, and MR's bucket picker. `boxOn`: the row's box is ticked; `replace`: both boxes of its
   * line are. `pick` is the row's bucket pick, which the view keeps beside the ticks; `onPick` sets it (null clears it). A click inside does not
   * tick the box.
   */
  leftCells?(
    side: ViewSideWire, line: ViewLineWire, g: ViewGroupWire, boxOn: boolean, replace: boolean,
    pick: BucketPick | undefined, onPick: (pick: BucketPick | null) => void,
  ): ReactNode;
  /** The links of a left row: Edit, Reject; MR's Dismiss on a correction. A click inside does not tick the box. */
  rowLinks(side: ViewSideWire, g: ViewGroupWire): ReactNode;
  /** Under a group's head: IB's assumed day (close, high, flag, "Edit and book"); VR's "before this cycle". */
  groupHead?(g: ViewGroupWire): ReactNode;
  errorText(code: string, refused: RefusedKeyWire): string;
  press(runId: number, body: PressBodyWire): Promise<PressResultWire>;
  /** A reason that keeps "Confirm checked" disabled (MR D-MR3 "Choose a bucket"), else null. */
  blocks?(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, picks: ReadonlyMap<TickId, BucketPick>): string | null;
  /** IB: answers an ask (cycle-end, early-loss, rebook-later) with the accept to press again with, or null when the owner backs out. */
  askAccept?(ask: IbAskWire): Promise<PressBodyWire['accept'] | null>;
}
