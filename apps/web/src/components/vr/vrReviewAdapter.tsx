// What Value Rebalancing gives the pending review (spec D28, D30, D-VR3): a waiting row's tags and its Edit and Reject links, a group's
// screenshots and its "before this cycle" note, VR's words for a refusal, and the press. One adapter serves every run of a page: it reads the
// run from the group, and a closed run is known by the greying the server put on its rows.
import type { ReactNode } from 'react';
import { vrApi } from '../../api.vr';
import type { VrPendingDto } from '../../api.vr.types';
import { codeText, type Translate } from '../../errortext';
import { ReviewShots, storedShots } from '../pending/PendingReviewShots';
import { PendingRowActions } from '../pending/PendingRowActions';
import { pendingFillText } from '../pending/pendingText';
import type { ViewGroupWire, ViewLineWire, ViewSideWire, ViewTagWire } from '../pending/pendingViewTypes';
import type { ReviewAdapter } from '../pending/reviewAdapter';
import type { KeepAskRow } from '../pending/useKeepAsk';
import { Badge } from '../ui';
import { vrDupText } from './vrDupText';

/** A waiting row as its links hand it to the page: its run, its id, the figures the edit dialog opens with and what the keep question asks about. */
export interface VrReviewRow extends KeepAskRow, Pick<VrPendingDto, 'id' | 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderPrice' | 'dateRead'> {
  runId: number;
}

export interface VrReviewAdapterOptions {
  t: Translate;
  /** The run's ticker, for the group heads and the run titles; null leaves it out. */
  tickerOf(runId: number): string | null;
  onEdit(row: VrReviewRow): void;
  onReject(row: VrReviewRow): void;
}

/**
 * The left side of a line (key `L<id>`) as the row it shows. A row with no date read takes the day of its group: the view shows it there and a
 * tick books it there, so the edit dialog opens with that day, and saving confirms it.
 */
export function vrReviewRow(side: ViewSideWire, g: ViewGroupWire): VrReviewRow {
  const dateRead = !side.tags.some((tag) => tag.t === 'undated');
  return {
    runId: g.runId,
    id: Number(side.key.slice(1)),
    side: side.side,
    shares: side.shares,
    price: side.price ?? '',
    fee: side.fee,
    filledOn: dateRead ? side.filledOn : g.day,
    orderPrice: side.orderPrice,
    dateRead,
    hasImage: side.hasImage,
    imageKept: side.imageKept,
    edited: side.edited,
  };
}

/** What a mark cites, in the words of the old badge. The tag has no order price of the cited entry; an impossible price cites the row's own. */
function markText(t: Translate, side: ViewSideWire): string | null {
  const mark = side.tags.find((tag): tag is Extract<ViewTagWire, { t: 'mark' }> => tag.t === 'mark');
  if (mark === undefined) return null;
  const kind = mark.kind as NonNullable<VrPendingDto['dupOf']>['kind'];
  return vrDupText(t, {
    dupPrice: mark.price,
    dupOf: { price: mark.price, kind, on: mark.on, shares: mark.shares, orderPrice: kind === 'impossible' ? side.orderPrice : null },
  });
}

/** Under a left row: its possible-duplicate mark, unless the line is the update that explains it, and "edited". */
function rowTags(t: Translate, side: ViewSideWire, line: ViewLineWire): ReactNode {
  const id = side.key.slice(1);
  const mark = line.kind === 'update' ? null : markText(t, side);
  if (mark === null && !side.edited) return null;
  return (
    <>
      {mark !== null && (
        <span data-testid={`vrPendingDup-${id}`}>
          <Badge tone="warning">{mark}</Badge>
        </span>
      )}
      {side.edited && (
        <span data-testid={`vrPendingEdited-${id}`} className="text-muted-foreground">
          {t('pendingView.tag.edited')}
        </span>
      )}
    </>
  );
}

/** Under a group's head: "before this cycle" for a day before the current cycle's start, and each screenshot still stored, by its number. */
function groupNotes(t: Translate, group: ViewGroupWire): ReactNode {
  if (!group.beforeCycle && storedShots(group).length === 0) return null;
  const gid = `${group.runId}-${group.key}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {group.beforeCycle && (
        <span data-testid={`vrReviewBeforeCycle-${gid}`}>
          <Badge tone="warning">{t('pendingView.group.beforeCycle')}</Badge>
        </span>
      )}
      <ReviewShots group={group} testIdPrefix="vrReview" />
    </div>
  );
}

export function vrReviewAdapter({ t, tickerOf, onEdit, onReject }: VrReviewAdapterOptions): ReviewAdapter {
  return {
    strategy: 'vr',
    testIdPrefix: 'vrReview',
    ticker: (g) => tickerOf(g.runId),
    leftCells: (side, line) => rowTags(t, side, line),
    rowLinks: (side, g) => {
      const row = vrReviewRow(side, g);
      return (
        <PendingRowActions
          testIdPrefix="vrPending"
          row={row}
          fill={pendingFillText(t, row, 'vr.pendingFillLine')}
          canEdit={side.disabled !== 'run-closed'}
          onEdit={() => onEdit(row)}
          onReject={() => onReject(row)}
        />
      );
    },
    groupHead: (g) => groupNotes(t, g),
    // VR's own codes, then the press's (`pendingErr.*`), then the words every screen shares.
    errorText: (code) => codeText(t, code, ['vrErr', 'pendingErr']),
    press: (runId, body) => vrApi.confirmChecked(runId, body),
  };
}
