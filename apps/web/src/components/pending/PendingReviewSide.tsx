// One side of a line of the pending review (spec D32, D33): its box, where it comes from and its figures, and under them why the box is greyed
// and the strategy's own cells. Wide, the left side has its box at the left edge and the right side at the right edge; narrow, both rows share
// one set of columns with the box at the left.
import { useId } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { useT } from '../../i18n';
import { Badge } from '../ui';
import { boxLabel, feeText, priceText, sideOrderWords, sideWord, sourceWord, type Figure, type Place } from './pendingReviewText';
import type { TickId } from './pendingTicks';
import type { SideWire, ViewGroupWire, ViewSideWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

type Strategy = ReviewAdapter['strategy'];

const COLUMNS = {
  left: 'grid-cols-[16px_72px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_64px]',
  leftIb: 'grid-cols-[16px_72px_minmax(0,1.9fr)_minmax(0,0.6fr)_minmax(0,1fr)_64px]',
  right: 'grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_64px_80px_16px]',
  rightIb: 'grid-cols-[minmax(0,1.9fr)_minmax(0,0.6fr)_minmax(0,1fr)_64px_80px_16px]',
  narrow: 'grid-cols-[16px_64px_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_56px]',
  narrowIb: 'grid-cols-[16px_64px_minmax(0,1.7fr)_minmax(0,0.6fr)_minmax(0,1fr)_56px]',
};

/** The grid of a side's cells; the column heads and IB's replaced orders line up on the same one. */
export function sideGrid(place: Place, narrow: boolean, ib: boolean): string {
  const columns = narrow ? (ib ? COLUMNS.narrowIb : COLUMNS.narrow) : place === 'left' ? (ib ? COLUMNS.leftIb : COLUMNS.left) : ib ? COLUMNS.rightIb : COLUMNS.right;
  return `grid ${columns} items-center gap-y-1 ${narrow ? 'gap-x-1.5 px-2' : 'gap-x-2.5 px-2.5'}`;
}

export const LEFT_TINT = 'bg-info/[0.07]';
const NUM = 'justify-self-end whitespace-nowrap tabular-nums';
const PILL = 'whitespace-nowrap rounded-full px-1.5 text-[10.5px]';

/** Where a side comes from: the screenshot's number or "assumed" as a pill, a booked fill's source as plain words. */
export function SourceMark({ text, kind }: { text: string; kind: 'shot' | 'assumed' | 'typed' | 'booked' }) {
  if (kind === 'shot') return <span className={`${PILL} border border-info/45 text-info`}>{text}</span>;
  if (kind === 'assumed') return <span className={`${PILL} border border-dashed border-violet-400/80 bg-violet-500/10 text-violet-600 dark:text-violet-300`}>{text}</span>;
  return <span className={`whitespace-nowrap text-[11px] ${kind === 'typed' ? 'border-b border-dotted border-muted-foreground text-foreground/80' : 'text-muted-foreground'}`}>{text}</span>;
}

/** IB's order cell: the side as a badge, then the order's type and price. */
export function OrderCell({ side, words }: { side: SideWire; words: string }) {
  const t = useT();
  return (
    <>
      <Badge tone={side === 'buy' ? 'info' : 'primary'}>{sideWord(t, side)}</Badge>{' '}
      <span className="whitespace-nowrap">{words}</span>
    </>
  );
}

/** The column heads of a side. Narrow, one row heads both rows of every card. */
export function ReviewHeads({ place, strategy, narrow }: { place: Place; strategy: Strategy; narrow: boolean }) {
  const t = useT();
  const ib = strategy === 'ib';
  const col = (key: string, end = true) => (
    <span data-col={key} className={end ? 'justify-self-end' : ''}>
      {t(`pendingView.col.${key}`)}
    </span>
  );
  const who = narrow ? <span /> : col(place === 'right' ? (strategy === 'mr' ? 'bucket' : 'from') : ib ? 'source' : 'shot', false);
  const figures = (
    <>
      {col('order', !ib)}
      {col(place === 'left' && !ib && !narrow ? 'filledOrdered' : 'shares')}
      {col('fill')}
      {col('fee')}
    </>
  );
  const tint = place === 'left' && !narrow ? LEFT_TINT : '';
  return (
    <div className={`${sideGrid(place, narrow, ib)} py-1 text-[11px] text-muted-foreground ${tint}`}>
      {place === 'right' && !narrow ? <>{figures}{who}<span /></> : <><span />{who}{figures}</>}
    </div>
  );
}

/** The empty cell of a line with one side, wide only: it keeps the three columns in line. */
export function ReviewVoid({ place }: { place: Place }) {
  const t = useT();
  return (
    <div className={`flex min-h-9 items-center justify-center px-2.5 py-1.5 text-[11px] italic text-muted-foreground/70 ${place === 'left' ? 'bg-info/[0.03]' : ''}`}>
      {t(`pendingView.void.${place}`)}
    </div>
  );
}

/** Narrow, the small word over where a row comes from: what a tick on it does, "TAKE" or "DELETE". */
export function ReviewVerb({ place, testId }: { place: Place; testId: string }) {
  const t = useT();
  return (
    <span data-testid={testId} className={`text-[9px] font-bold uppercase tracking-wider ${place === 'left' ? 'text-positive' : 'text-destructive'}`}>
      {t(`pendingView.verb.${place === 'left' ? 'take' : 'delete'}`)}
    </span>
  );
}

/** The colours of a side: tinted left, plain right; ticked, green with a bar (take) or red with a bar (delete). `live`: a click ticks it. */
export function sideTint(place: Place, checked: boolean, live: boolean, narrow: boolean): string {
  const cursor = live ? 'cursor-pointer' : '';
  if (place === 'left') {
    return checked ? `bg-positive/15 shadow-[inset_3px_0_0_hsl(var(--positive))] ${cursor}` : `${LEFT_TINT} ${live ? 'hover:bg-info/[0.13]' : ''} ${cursor}`;
  }
  const bar = narrow ? 'shadow-[inset_3px_0_0_hsl(var(--danger))]' : 'shadow-[inset_-3px_0_0_hsl(var(--danger))]';
  return checked ? `bg-destructive/15 ${bar} ${cursor}` : `${live ? 'hover:bg-foreground/5' : ''} ${cursor}`;
}

/** A click on a side ticks its box, but not a click on a control, nor one inside the strategy's own cells. */
export function isOwnClick(e: MouseEvent<HTMLElement>): boolean {
  return (e.target as HTMLElement).closest('[data-review-own], input, button, a, select, textarea, label') !== null;
}

export interface ReviewSideProps {
  place: Place;
  side: ViewSideWire;
  group: ViewGroupWire;
  id: TickId;
  checked: boolean;
  /** The box cannot be ticked now: it is greyed, or the view is busy. */
  disabled: boolean;
  /** Why the box is greyed or hand only, shown under the figures and read as the box's description. */
  reason: string | null;
  /** The box's tooltip: a `same` line's "already booked", which the middle column already says. */
  title?: string;
  /** The id of the line's outcome, which describes the box. */
  outcomeId: string;
  differs: ReadonlySet<Figure>;
  /** A `same` line: its cells are dimmed. */
  dim: boolean;
  strategy: Strategy;
  testIdPrefix: string;
  narrow: boolean;
  onBox: (value: boolean) => void;
  /** The strategy's own cells and links (left rows). */
  children?: ReactNode;
}

export function ReviewSide({ place, side, group, id, checked, disabled, reason, title, outcomeId, differs, dim, strategy, testIdPrefix: p, narrow, onBox, children }: ReviewSideProps) {
  const t = useT();
  const whyId = useId();
  const ib = strategy === 'ib';
  const boxLast = place === 'right' && !narrow;
  const tone = (name: Figure): string =>
    place === 'right' && checked ? 'text-destructive line-through decoration-destructive' : differs.has(name) ? 'text-warning' : name === 'fee' ? 'text-muted-foreground' : '';
  const figure = (name: Figure, content: ReactNode, shape = NUM) => (
    <span data-fig={name} data-differs={differs.has(name) || undefined} className={`${shape} ${tone(name)} ${differs.has(name) ? '-mx-1 rounded bg-warning/20 px-1' : ''}`}>
      {content}
    </span>
  );
  const partial = place === 'left' && !ib && side.orderedShares !== null;
  const order = ib
    ? figure('order', <OrderCell side={side.side} words={sideOrderWords(t, side)} />, `flex min-w-0 items-center gap-x-1.5 ${narrow ? 'flex-wrap' : ''}`)
    : figure('order', priceText(side.orderPrice));
  const figures = (
    <>
      {order}
      {figure(
        'shares',
        partial ? (
          <>
            {side.shares < side.orderedShares! ? <span className="text-warning">{side.shares}</span> : side.shares} / {side.orderedShares}
          </>
        ) : (
          side.shares
        ),
      )}
      {figure('fill', priceText(side.price))}
      {figure('fee', feeText(t, side.fee))}
    </>
  );
  const sourceKind = place === 'left' ? (side.badge === 'assumed' ? 'assumed' : 'shot') : side.bucket === null && side.source === 'typed' ? 'typed' : 'booked';
  const who = (
    <span className={narrow ? 'flex min-w-0 flex-col items-start gap-px' : 'flex min-w-0 items-center'}>
      {narrow && <ReviewVerb place={place} testId={`${p}Verb-${id}`} />}
      <SourceMark text={sourceWord(t, side, place)} kind={sourceKind} />
    </span>
  );
  const box = (
    <input
      type="checkbox"
      data-testid={`${p}Box-${id}`}
      className={`h-3.5 w-3.5 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${place === 'left' ? 'accent-positive' : 'accent-destructive'}`}
      checked={checked}
      disabled={disabled}
      title={title}
      aria-label={boxLabel(t, side, place, group)}
      aria-describedby={reason === null ? outcomeId : `${outcomeId} ${whyId}`}
      onChange={(e) => onBox(e.target.checked)}
    />
  );
  return (
    <div
      data-testid={`${p}Side-${id}`}
      data-place={place}
      data-on={checked || undefined}
      className={`${sideGrid(place, narrow, ib)} py-1.5 text-xs ${narrow ? '' : 'min-h-9'} ${sideTint(place, checked, !disabled, narrow)} ${dim ? '[&>:not([data-sub])]:opacity-50' : ''}`}
      onClick={(e) => {
        if (!disabled && !isOwnClick(e)) onBox(!checked);
      }}
    >
      {boxLast ? <>{figures}{who}{box}</> : <>{box}{who}{figures}</>}
      {(reason !== null || children) && (
        <div data-sub className={`col-span-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] ${boxLast ? 'col-start-1 justify-end' : 'col-start-2'}`}>
          {reason !== null && (
            <span id={whyId} data-testid={`${p}Why-${id}`} className="text-muted-foreground">
              {reason}
            </span>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
