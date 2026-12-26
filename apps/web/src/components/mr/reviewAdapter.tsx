// What mean reversion gives the pending review (spec D15, D30, D-MR3, D-MR5): a waiting row's notes and its bucket picker, live for a booking
// and fixed to the fill's own bucket for a replace or an applied correction; Edit and Reject on a row and Dismiss on a correction; a group's
// screenshots; MR's words for a refusal; the press; and the reason that holds "Confirm checked" back while a ticked sell needs a bucket.
// One adapter serves every run of a page: it reads the run from the group. The view keeps the picks beside its ticks and hands each row its own.
import { useEffect, useId, type ReactNode } from 'react';
import { api } from '../../api';
import { codeText, type Translate } from '../../errortext';
import { useT } from '../../i18n';
import { ReviewShots, storedShots } from '../pending/PendingReviewShots';
import { fillWords } from '../pending/pendingReviewText';
import { PendingRowActions } from '../pending/PendingRowActions';
import { isCorrectionKey, tickId, type BucketPick } from '../pending/pendingTicks';
import type { MrPickWire, PressResultWire, ViewGroupWire, ViewLineWire, ViewSideWire } from '../pending/pendingViewTypes';
import type { ReviewAdapter } from '../pending/reviewAdapter';
import { NARROW_LINK } from '../pending/useNarrow';
import type { KeepAskRow } from '../pending/useKeepAsk';
import { MrBucketSelect } from './BucketSelect';

/** A waiting row as its links hand it to the page: its run, its id, the figures the edit dialog opens with and what the keep question asks about. */
export interface MrReviewRow extends KeepAskRow {
  runId: number;
  id: number;
  captureId: number | null;
  side: 'buy' | 'sell';
  shares: number;
  /** Myriadths; '' for a price that was not read. */
  price: string;
  /** Cents; null is the automatic fee. */
  fee: number | null;
  filledOn: string;
}

export interface MrReviewAdapterOptions {
  t: Translate;
  /** The run's ticker, for the group heads and the run titles; null leaves it out (a run's own tab). */
  tickerOf(runId: number): string | null;
  /** The left keys the last press of their run refused `choose-bucket`: a sell among them needs a bucket, whatever the read says. */
  chooseBucket: ReadonlySet<string>;
  onEdit(row: MrReviewRow): void;
  onReject(row: MrReviewRow): void;
  onDismiss(correctionId: number): void;
  /** A run's press was answered. */
  onAnswer(runId: number, result: PressResultWire): void;
}

const isCorrection = (side: ViewSideWire): boolean => isCorrectionKey(side.key);

/**
 * The left side of a line (key `L<id>`) as the row it shows. A row with no date read takes the day of its group: the view shows it there and a
 * tick books it there, so the edit dialog opens with that day.
 */
export function mrReviewRow(side: ViewSideWire, g: ViewGroupWire): MrReviewRow {
  return {
    runId: g.runId,
    id: Number(side.key.slice(1)),
    captureId: side.captureId,
    side: side.side,
    shares: side.shares,
    price: side.price ?? '',
    fee: side.fee,
    filledOn: side.tags.some((tag) => tag.t === 'undated') ? g.day : side.filledOn,
    hasImage: side.hasImage,
    imageKept: side.imageKept,
    edited: side.edited,
  };
}

/** The buckets a row may be booked to: the held ones for a sell; for a buy those that take more, and the empty ones it can start. */
const choicesOf = (side: ViewSideWire, pick: MrPickWire) => (side.side === 'sell' ? { held: pick.held, empty: [] } : { held: pick.mergeable, empty: pick.empty });

/** A pick is a choice of this read: a held bucket for a sell; for a buy a bucket that is still what the pick read it as (to start, or to add to). */
function offered(side: ViewSideWire, pick: MrPickWire, chosen: BucketPick): boolean {
  const { held, empty } = choicesOf(side, pick);
  if (side.side === 'buy' && chosen.bucketIntent === 'start') return chosen.bucketIdx !== null && empty.includes(chosen.bucketIdx);
  return held.some((b) => b.index === chosen.bucketIdx);
}

/** A sell needs a bucket picked before it is booked: the read's dry run could not tell which bucket sold it, or the last press said so. */
const needsBucket = (side: ViewSideWire, chooseBucket: ReadonlySet<string>): boolean =>
  side.side === 'sell' && (side.pick?.needsBucket === true || chooseBucket.has(side.key));

interface BucketPickerProps {
  side: ViewSideWire;
  pick: MrPickWire;
  chosen: BucketPick | undefined;
  onPick: (pick: BucketPick | null) => void;
  /** The row is ticked to be booked and needs a bucket that is not picked yet. */
  asked: boolean;
}

/** The live picker of a row that books a fill of its own. A pick the read no longer offers is dropped: the row is back on Automatic. */
function BucketPicker({ side, pick, chosen, onPick, asked }: BucketPickerProps) {
  const t = useT();
  const needsId = useId();
  const { held, empty } = choicesOf(side, pick);
  const gone = chosen !== undefined && !offered(side, pick, chosen);
  useEffect(() => {
    if (gone) onPick(null);
    // Once per pick that left the read; `onPick` is the view's setter for this row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);
  return (
    <>
      <label className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <span aria-hidden="true">{t('fillBucket')}</span>
        <MrBucketSelect
          compact
          // Every row has a picker: each says whose bucket it picks.
          aria-label={t('pendingRowAction', { action: t('fillBucket'), fill: fillWords(t, side) })}
          aria-describedby={asked ? needsId : undefined}
          data-testid={`mrPendingBucket-${side.key}`}
          invalid={asked}
          value={chosen === undefined || gone || chosen.bucketIdx === null ? '' : String(chosen.bucketIdx)}
          side={side.side}
          held={held}
          empty={empty}
          onChange={(value) => {
            if (value === '') onPick(null);
            else onPick({ bucketIdx: Number(value), bucketIntent: side.side === 'sell' ? null : empty.includes(Number(value)) ? 'start' : 'add' });
          }}
        />
      </label>
      {asked && (
        <span id={needsId} data-testid={`mrPendingNeedsBucket-${side.key}`} className="text-warning">
          {t('pendingNeedsBucket')}
        </span>
      )}
    </>
  );
}

/** Under a left row: what the screenshot says of its bucket, "edited", and the bucket it is booked to. */
function rowCells(
  opts: MrReviewAdapterOptions, side: ViewSideWire, line: ViewLineWire, boxOn: boolean, replace: boolean,
  chosen: BucketPick | undefined, onPick: (pick: BucketPick | null) => void,
): ReactNode {
  const { t } = opts;
  const note = 'text-muted-foreground';
  // A replace and an applied correction change the booked fill where it is.
  const fixed = replace && line.right !== null && line.right.bucket !== null && (
    <span data-testid={`mrPendingBucketFixed-${side.key}`} className={note}>
      {t('pendingView.mr.bucketAsBooked', { n: line.right.bucket + 1 })}
    </span>
  );
  if (isCorrection(side)) return fixed;
  const has = (name: string) => side.tags.some((tag) => tag.t === name);
  return (
    <>
      {has('matches-order') && (
        <span data-testid={`mrPendingMatches-${side.key}`} className="rounded-full bg-positive/10 px-1.5 text-positive">
          {t('bucketMatchesOrder')}
        </span>
      )}
      {has('merge-hint') && (
        <span data-testid={`mrPendingSeveral-${side.key}`} className={note}>
          {t('pendingView.mr.severalBuys')}
        </span>
      )}
      {side.edited && (
        <span data-testid={`mrPendingEdited-${side.key}`} className={note}>
          {t('pendingView.tag.edited')}
        </span>
      )}
      {fixed}
      {/* A greyed row cannot be booked, so it has nothing to pick. */}
      {!replace && side.disabled === null && side.pick !== undefined && (
        <BucketPicker
          side={side}
          pick={side.pick}
          chosen={chosen}
          onPick={onPick}
          asked={boxOn && needsBucket(side, opts.chooseBucket) && (chosen === undefined || chosen.bucketIdx === null)}
        />
      )}
    </>
  );
}

/** Dismiss, the one link of a correction's line, named by its proposal. */
function DismissLink({ t, side, onDismiss }: { t: Translate; side: ViewSideWire; onDismiss: () => void }) {
  const id = side.key.slice(1);
  return (
    <button
      type="button"
      data-testid={`mrPendingDismiss-${id}`}
      aria-label={t('pendingRowAction', { action: t('correctionDismiss'), fill: fillWords(t, side) })}
      className={`rounded px-1.5 py-px text-[11px] text-muted-foreground hover:enabled:bg-foreground/10 hover:enabled:text-destructive disabled:cursor-default disabled:opacity-40 ${NARROW_LINK}`}
      onClick={onDismiss}
    >
      {t('correctionDismiss')}
    </button>
  );
}

/** The first ticked sell that books a fill of its own, needs a bucket and has none picked; null when no row holds the press back. */
function unpicked(opts: MrReviewAdapterOptions, groups: readonly ViewGroupWire[], on: ReadonlySet<string>, picks: ReadonlyMap<string, BucketPick>): ViewSideWire | null {
  for (const g of groups) {
    for (const { left, right } of g.lines) {
      if (left === null || isCorrection(left) || !on.has(tickId(g, left.key))) continue;
      if (right !== null && on.has(tickId(g, right.key))) continue;
      const chosen = picks.get(tickId(g, left.key));
      if (needsBucket(left, opts.chooseBucket) && (chosen === undefined || chosen.bucketIdx === null)) return left;
    }
  }
  return null;
}

export function mrReviewAdapter(opts: MrReviewAdapterOptions): ReviewAdapter {
  const { t } = opts;
  return {
    strategy: 'mr',
    testIdPrefix: 'mrReview',
    ticker: (g) => opts.tickerOf(g.runId),
    leftCells: (side, line, _g, boxOn, replace, pick, onPick) => rowCells(opts, side, line, boxOn, replace, pick, onPick),
    rowLinks: (side, g) => {
      if (isCorrection(side)) return <DismissLink t={t} side={side} onDismiss={() => opts.onDismiss(Number(side.key.slice(1)))} />;
      const row = mrReviewRow(side, g);
      return (
        <PendingRowActions
          testIdPrefix="mrPending"
          row={row}
          fill={fillWords(t, side)}
          canEdit={side.disabled !== 'run-closed'}
          onEdit={() => opts.onEdit(row)}
          onReject={() => opts.onReject(row)}
        />
      );
    },
    groupHead: (g) =>
      storedShots(g).length === 0 ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <ReviewShots group={g} testIdPrefix="mrReview" />
        </div>
      ),
    // The words of the view's own codes first (a refused line names no bucket number), then the fill dialog's, then the press's.
    errorText: (code) => codeText(t, code, ['pendingView.mr.err', 'fillErr', 'pendingErr']),
    press: async (runId, body) => {
      const result = await api.confirmChecked(runId, body);
      opts.onAnswer(runId, result);
      return result;
    },
    blocks: (groups, on, picks) => {
      const row = unpicked(opts, groups, on, picks);
      return row === null ? null : t('pendingView.mr.chooseBucket', { fill: fillWords(t, row) });
    },
  };
}
