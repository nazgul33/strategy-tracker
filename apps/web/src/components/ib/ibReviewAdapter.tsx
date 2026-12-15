// What Infinite Buying gives the pending review (spec D4, D7, D8, D28, D30): a waiting row's plan label and its other notes, its Edit and Reject
// links, an assumed order's kind, a day's close, high, flag and "Edit and book", IB's words for a refusal, the press and the answer to an ask.
// The adapter holds no run: it reads the run from the group, and what only the page knows (the run detail, the dialogs) comes as callbacks.
import type { ReactNode } from 'react';
import { ibApi } from '../../api.ib';
import type { IbPendingDto, IbPendingLabel } from '../../api.ib.pending.types';
import type { IbAssumedDayDto, IbOrderKind } from '../../api.ib.types';
import { codeText, type Translate } from '../../errortext';
import { isoDate } from '../../format';
import { ReviewShots, storedShots } from '../pending/PendingReviewShots';
import { priceText } from '../pending/pendingReviewText';
import { PendingRowActions } from '../pending/PendingRowActions';
import { isAssumedKey, tickId } from '../pending/pendingTicks';
import type {
  IbAskWire, PressAcceptWire, PressBodyWire, PressResultWire, RefusedKeyWire, ViewGroupWire, ViewLineWire, ViewSideWire, ViewTagWire,
} from '../pending/pendingViewTypes';
import type { ReviewAdapter } from '../pending/reviewAdapter';
import type { KeepAskRow } from '../pending/useKeepAsk';
import { Badge } from '../ui';
import { LABEL_TONE, labelHint, labelText, pendingFillText } from './ibPendingRowText';
import { rowKindText } from './ibText';

/** A waiting row as its links hand it to the page: its run, its id, the figures it shows and what the keep question asks about. */
export interface IbReviewRow extends KeepAskRow, Pick<IbPendingDto, 'id' | 'side' | 'shares' | 'price' | 'filledOn'> {
  runId: number;
}

export interface IbReviewAdapterOptions {
  t: Translate;
  /** The run's ticker, for the group heads; null leaves it out. */
  tickerOf(runId: number): string | null;
  /** The assumed day of that date as the run detail lists it, null for any other day: its close and high on a day with rows, and "Edit and book". */
  assumedDay(runId: number, day: string): IbAssumedDayDto | null;
  /** A day's flag in words (the run's split block and an early sale change them). */
  flagText(runId: number, day: string, flag: string): string;
  /** The day a fill dated `day` that books with no order kind would settle, null when it takes nothing from any day. */
  settles(runId: number, day: string): string | null;
  /** The page settles, reads or presses: "Edit and book" rests. The view rests the row links itself. */
  busy: boolean;
  onEditAndBook(day: IbAssumedDayDto): void;
  onEdit(row: IbReviewRow): void;
  onReject(row: IbReviewRow): void;
  /** Answers an ask with everything accepted for its day in this press, or null when the owner backs out. */
  ask(ask: IbAskWire): Promise<PressAcceptWire | null>;
  /** A press is about to be sent; `again`: it answers an ask of the press before it. */
  onPress(again: boolean): void;
  onAnswer(result: PressResultWire): void;
}

const tagOf = <T extends ViewTagWire['t']>(side: ViewSideWire, name: T): Extract<ViewTagWire, { t: T }> | undefined =>
  side.tags.find((tag): tag is Extract<ViewTagWire, { t: T }> => tag.t === name);

/**
 * The left side of a line (key `L<id>`) as the row it shows. A row with no date read takes the day of its group: the view shows it there and a
 * tick books it there, so the edit dialog opens with that day.
 */
export function ibReviewRow(side: ViewSideWire, g: ViewGroupWire): IbReviewRow {
  return {
    runId: g.runId,
    id: Number(side.key.slice(1)),
    side: side.side,
    shares: side.shares,
    price: side.price ?? '',
    filledOn: tagOf(side, 'undated') === undefined ? side.filledOn : g.day,
    hasImage: side.hasImage,
    imageKept: side.imageKept,
    edited: side.edited,
  };
}

/**
 * A code of the press in words: IB's own (`ibErr.*`), then the press's (`pendingErr.*`), then the words every screen shares. The oldest-first
 * refusal names the day to settle first (`on`), a write after the run's close the day it closed (`closedOn`), a rebook that would end the next
 * cycle the morning it would end on (`endsOn`). A refusal with no day to name is worded with a dash.
 */
export function ibPressErrorText(t: Translate, code: string, refused: Pick<RefusedKeyWire, 'on' | 'closedOn' | 'endsOn'> = {}): string {
  const dated = refused.closedOn ?? refused.endsOn;
  const params = {
    ...(refused.on === undefined ? {} : { day: isoDate(refused.on) }),
    date: dated === undefined ? '—' : isoDate(dated),
  };
  return codeText(t, code, ['ibErr', 'pendingErr'], params);
}

const NOTE = 'text-muted-foreground';

/** Under an assumed order: which order it is, and why the close does not say it filled when that is more than "not filled". */
function orderNotes(t: Translate, side: ViewSideWire, g: ViewGroupWire): ReactNode {
  const tag = tagOf(side, 'assumed');
  if (tag === undefined) return null;
  const id = tickId(g, side.key);
  return (
    <>
      <span data-testid={`ibReviewOrder-${id}`} className={NOTE}>
        {rowKindText(t, tag.kind as IbOrderKind)}
      </span>
      {(tag.outcome === 'not-placed' || tag.outcome === 'uncertain') && (
        <span data-testid={`ibReviewOutcome-${id}`} className={NOTE}>
          {t(`ib.assumed.outcome.${tag.outcome}`)}
        </span>
      )}
    </>
  );
}

/**
 * Under a waiting row: how it stands against the day's orders (the label, with the plan's shares when they differ), the kind it books as, the
 * grown hint and the possible-duplicate mark unless the line is the update that explains them, and "edited".
 */
function rowNotes(t: Translate, side: ViewSideWire, line: ViewLineWire, g: ViewGroupWire, opts: IbReviewAdapterOptions): ReactNode {
  const id = side.key.slice(1);
  const label = tagOf(side, 'ib-label');
  const books = tagOf(side, 'books-as');
  const grown = line.kind === 'update' ? undefined : tagOf(side, 'grown');
  const mark = line.kind === 'update' ? undefined : tagOf(side, 'mark');
  // A fill with no order kind settles its day; a row that cannot be booked settles nothing.
  const settles = books === undefined || books.kind !== null || side.disabled !== null ? null : opts.settles(g.runId, g.day);
  return (
    <>
      {label !== undefined && (
        <span data-testid={`ibPendingLabel-${id}`} title={labelHint(t, label.label as IbPendingLabel) ?? undefined}>
          <Badge tone={LABEL_TONE[label.label as IbPendingLabel] ?? 'neutral'}>{labelText(t, label.label as IbPendingLabel)}</Badge>
        </span>
      )}
      {label !== undefined && label.planShares !== null && (
        <span data-testid={`ibPendingPlan-${id}`} className={NOTE}>
          {t('pendingView.ib.planShares', { n: label.planShares })}
        </span>
      )}
      {books !== undefined && (
        <span data-testid={`ibPendingBooks-${id}`} className={settles === null ? NOTE : 'text-warning'}>
          {books.kind !== null
            ? t('ib.pendingRows.booksAs', { kind: rowKindText(t, books.kind as IbOrderKind) })
            : settles === null
              ? t('ib.pendingRows.booksNoKind')
              : t('ib.pendingRows.booksNoKindSettles', { date: isoDate(settles) })}
        </span>
      )}
      {mark !== undefined && (
        <span data-testid={`ibPendingDup-${id}`}>
          <Badge tone="warning">{t('ib.pendingRows.possibleDuplicate', { price: priceText(mark.price) })}</Badge>
        </span>
      )}
      {grown !== undefined && (
        <span data-testid={`ibPendingGrown-${id}`} className="text-warning">
          {t('ib.pendingRows.grown', { booked: grown.from, n: side.shares })}
        </span>
      )}
      {side.edited && (
        <span data-testid={`ibPendingEdited-${id}`} className={NOTE}>
          {t('pendingView.tag.edited')}
        </span>
      )}
    </>
  );
}

/**
 * Under a group's head: the day's close and high (of an assumed day as the view has it, of a day with rows as the run detail lists it), its
 * flag in words, "Edit and book" for a day the run detail lists as assumed, and each screenshot still stored. The day not counted yet has its
 * "Edit and book" in the line above the view.
 */
function dayHead(g: ViewGroupWire, opts: IbReviewAdapterOptions): ReactNode {
  const { t } = opts;
  const gid = `${g.runId}-${g.key}`;
  const listed = opts.assumedDay(g.runId, g.day);
  const head = g.assumed ?? listed;
  const pending = g.assumed?.notCountedYet === true;
  const prices =
    head === null || head.close === null
      ? pending ? t('pendingView.ib.noCloseYet') : null
      : head.high === null
        ? t('pendingView.ib.close', { close: priceText(head.close) })
        : t('pendingView.ib.closeHigh', { close: priceText(head.close), high: priceText(head.high) });
  const flag = head === null || head.flag === null ? null : opts.flagText(g.runId, g.day, head.flag);
  if (prices === null && flag === null && listed === null && storedShots(g).length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {prices !== null && (
        <span data-testid={`ibReviewDay-${gid}`} className="tabular-nums">
          {prices}
        </span>
      )}
      {flag !== null && (
        <span data-testid={`ibAssumedFlag-${g.day}`} className="text-warning">
          {flag}
        </span>
      )}
      {listed !== null && (
        <button
          type="button"
          data-testid={`ibEditAndBook-${g.day}`}
          disabled={opts.busy}
          className="rounded px-1.5 py-px text-info hover:enabled:bg-foreground/10 disabled:cursor-default disabled:opacity-40 max-md:px-2.5 max-md:py-1.5"
          onClick={() => opts.onEditAndBook(listed)}
        >
          {t('ib.assumed.editAndBook')}
        </button>
      )}
      <ReviewShots group={g} testIdPrefix="ibReview" />
    </div>
  );
}

export function ibReviewAdapter(opts: IbReviewAdapterOptions): ReviewAdapter {
  const { t } = opts;
  return {
    strategy: 'ib',
    testIdPrefix: 'ibReview',
    ticker: (g) => opts.tickerOf(g.runId),
    leftCells: (side, line, g) => (isAssumedKey(side.key) ? orderNotes(t, side, g) : rowNotes(t, side, line, g, opts)),
    rowLinks: (side, g) => {
      // An assumed order is no row: it has "Edit and book" on its day.
      if (isAssumedKey(side.key)) return null;
      const row = ibReviewRow(side, g);
      return (
        <PendingRowActions
          testIdPrefix="ibPending"
          row={row}
          fill={pendingFillText(t, row)}
          onEdit={() => opts.onEdit(row)}
          onReject={() => opts.onReject(row)}
        />
      );
    },
    groupHead: (g) => dayHead(g, opts),
    errorText: (code, refused) => ibPressErrorText(t, code, refused),
    press: async (runId: number, body: PressBodyWire) => {
      opts.onPress(body.accept !== undefined && body.accept !== null);
      const result = await ibApi.confirmChecked(runId, body);
      opts.onAnswer(result);
      return result;
    },
    askAccept: (ask) => opts.ask(ask),
  };
}
