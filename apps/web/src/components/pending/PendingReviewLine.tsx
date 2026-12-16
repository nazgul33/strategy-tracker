// One line of the pending review (spec D16, D32 to D34): the screenshot row on the left, the booked fill on the right, and between them the
// line's kind, its note and what the ticks will do. Wide, three columns; narrow, one card with the middle as its top strip, and a `same` line
// folded to that strip.
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { lineOutcome } from './pendingOutcome';
import { ReviewSide, ReviewVoid } from './PendingReviewSide';
import { dayHasTick, differingFigures, fillWords, kindKey, noteText, outcomeTone, sideReason, type Place, type Tone } from './pendingReviewText';
import { tickId, type BucketPick, type TickId } from './pendingTicks';
import type { LineKind, RefusedKeyWire, ViewGroupWire, ViewLineWire, ViewSideWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

/** Wide: the left side, the middle column, the right side. The band, the column heads and IB's rows sit on the same grid. */
export const LINE_GRID = 'grid grid-cols-[minmax(0,1fr)_160px_minmax(0,1fr)]';
export const LINE_RULE = 'border-t border-border/60';
/** Narrow: a card, set off from the one above it. */
export const CARD = 'border-t-[6px] border-background';
export const MIDDLE = 'flex flex-col items-center justify-center gap-0.5 border-x border-border/60 px-1.5 py-1 text-center';
export const STRIP = 'flex w-full items-center justify-between gap-2 bg-muted/60 px-2 py-1 text-left';

const KIND_STYLE: Record<LineKind, { glyph: string; className: string }> = {
  same: { glyph: '=', className: 'bg-muted text-muted-foreground' },
  update: { glyph: '↻', className: 'bg-warning/15 text-warning' },
  differs: { glyph: '≠', className: 'bg-violet-500/15 text-violet-600 dark:text-violet-300' },
  new: { glyph: '+', className: 'bg-positive/15 text-positive' },
  'booked-only': { glyph: '', className: 'border border-destructive/45 text-destructive' },
};
const TONE_CLASS: Record<Tone, string> = {
  dim: 'text-muted-foreground',
  pos: 'text-positive',
  dng: 'text-destructive',
  warn: 'font-semibold text-warning',
};

const shown = (node: ReactNode): boolean => node !== null && node !== undefined && node !== false && node !== '';

/** What the ticks of a line will do. The words carry the id: they describe the line's boxes. */
export function ReviewOutcome({ id, testId, text, tone }: { id: string; testId: string; text: string; tone: Tone }) {
  return (
    <span className={`text-[10.5px] ${TONE_CLASS[tone]}`}>
      <span aria-hidden="true">{tone === 'warn' ? '⚠ ' : '→ '}</span>
      <span id={id} data-testid={testId} data-tone={tone}>
        {text}
      </span>
    </span>
  );
}

/** What a refused day left on a line (D26): the failing line's worded reason, or that another line of the day held it. */
export function ReviewRefusal({ refusal, heldBy, lineKey, adapter }: { refusal: RefusedKeyWire; heldBy?: string | null; lineKey: string; adapter: ReviewAdapter }) {
  const t = useT();
  const shape = 'col-span-full whitespace-pre-line px-2.5 py-1 text-xs';
  if (refusal.error === 'pending-day-held') {
    return (
      <p data-testid={`${adapter.testIdPrefix}Held-${lineKey}`} className={`${shape} bg-warning/10 text-warning`}>
        {heldBy !== null && heldBy !== undefined ? t('pendingView.held', { line: heldBy }) : adapter.errorText(refusal.error, refusal)}
      </p>
    );
  }
  return (
    <p role="alert" data-testid={`${adapter.testIdPrefix}Error-${lineKey}`} className={`${shape} bg-destructive/10 text-destructive`}>
      {adapter.errorText(refusal.error, refusal)}
    </p>
  );
}

export interface PendingReviewLineProps {
  line: ViewLineWire;
  group: ViewGroupWire;
  on: ReadonlySet<TickId>;
  onBox: (id: TickId, value: boolean) => void;
  /** The bucket picks, which the view keeps beside the ticks; they pass through to the adapter's left cells. */
  picks: ReadonlyMap<TickId, BucketPick>;
  onPick: (id: TickId, pick: BucketPick | null) => void;
  adapter: ReviewAdapter;
  /** What the last press refused on this line: its own code, or `pending-day-held`. */
  refusal?: RefusedKeyWire;
  /** The line a held line was refused with, as a sentence ("Buy 3 @ $30.10"), when it is shown. */
  heldBy?: string | null;
  narrow: boolean;
  /** The view is reading or pressing: nothing can be ticked. */
  busy?: boolean;
}

export function PendingReviewLine({ line, group, on, onBox, picks, onPick, adapter, refusal, heldBy, narrow, busy = false }: PendingReviewLineProps) {
  const t = useT();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const { kind, left, right } = line;
  const p = adapter.testIdPrefix;
  const leftId = left === null ? null : tickId(group, left.key);
  const rightId = right === null ? null : tickId(group, right.key);
  const l = leftId !== null && on.has(leftId);
  const r = rightId !== null && on.has(rightId);
  const lineKey = (leftId ?? rightId)!;
  const kindId = `${uid}k`;
  const outId = `${uid}o`;
  const outcome = lineOutcome(line, l, r, { strategy: adapter.strategy, dayHasTick: dayHasTick(group, on) });
  const differs = differingFigures(line);
  const folds = narrow && kind === 'same';

  const side = (place: Place, s: ViewSideWire | null, id: TickId | null, checked: boolean) => {
    if (s === null || id === null) return narrow ? null : <ReviewVoid place={place} />;
    const reason = sideReason(t, s, place, l);
    const greyed = s.disabled !== null || (place === 'right' && s.notAlone !== null && !l);
    // The middle column of a `same` line already says "already booked": the sides keep it as the box's tooltip.
    const said = s.disabled === 'same';
    const cells = place === 'left' ? adapter.leftCells?.(s, line, group, l, l && r, picks.get(id), (pick) => onPick(id, pick)) : null;
    const links = place === 'left' ? adapter.rowLinks(s, group) : null;
    return (
      <ReviewSide
        place={place}
        side={s}
        group={group}
        id={id}
        checked={checked}
        disabled={greyed || busy}
        reason={said ? null : reason}
        title={said ? (reason ?? undefined) : undefined}
        outcomeId={outId}
        differs={differs}
        dim={kind === 'same'}
        strategy={adapter.strategy}
        testIdPrefix={p}
        narrow={narrow}
        onBox={(value) => onBox(id, value)}
      >
        {(shown(cells) || shown(links)) && (
          // The strategy's own controls: a click here never ticks the box, and they rest while the view is busy. The fieldset is there to
          // rest them, not to group them: each control names its own row.
          <fieldset role="presentation" data-review-own disabled={busy} className="contents">
            {cells}
            {shown(links) && <span className="ml-auto flex items-center gap-2">{links}</span>}
          </fieldset>
        )}
      </ReviewSide>
    );
  };

  const style = KIND_STYLE[kind];
  // A folded line has no figures to show, so its strip names the fill.
  const note = folds ? fillWords(t, (left ?? right)!) : noteText(t, line);
  const badge = (
    <>
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-px text-[10.5px] font-semibold ${style.className}`}>
        {style.glyph !== '' && <span aria-hidden="true">{style.glyph}</span>}
        <span id={kindId} data-testid={`${p}Kind-${lineKey}`}>
          {t(kindKey(kind))}
        </span>
      </span>
      {note !== null && (
        <span data-testid={`${p}Note-${lineKey}`} className="text-[10.5px] tabular-nums text-muted-foreground">
          {note}
        </span>
      )}
    </>
  );
  const out = <ReviewOutcome id={outId} testId={`${p}Out-${lineKey}`} text={t(`pendingView.out.${outcome.key}`)} tone={outcomeTone(outcome.key, outcome.amber)} />;
  const strip = (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        {folds && <span aria-hidden="true" className="text-muted-foreground">{open ? '▾' : '▸'}</span>}
        {badge}
      </span>
      {out}
    </>
  );
  const leftSide = side('left', left, leftId, l);
  const rightSide = side('right', right, rightId, r);

  return (
    <div role="group" aria-labelledby={kindId} data-testid={`${p}Line-${lineKey}`} data-kind={kind} className={narrow ? CARD : `${LINE_GRID} ${LINE_RULE}`}>
      {!narrow && (
        <>
          {leftSide}
          <div className={MIDDLE}>
            <div className="flex flex-wrap items-center justify-center gap-x-1.5">{badge}</div>
            {out}
          </div>
          {rightSide}
        </>
      )}
      {narrow && !folds && (
        <div data-testid={`${p}Strip-${lineKey}`} className={STRIP}>
          {strip}
        </div>
      )}
      {folds && (
        <button type="button" data-testid={`${p}Strip-${lineKey}`} aria-expanded={open} className={STRIP} onClick={() => setOpen(!open)}>
          {strip}
        </button>
      )}
      {narrow && (!folds || open) && (
        <>
          {leftSide}
          {rightSide}
        </>
      )}
      {refusal !== undefined && <ReviewRefusal refusal={refusal} heldBy={heldBy} lineKey={lineKey} adapter={adapter} />}
    </div>
  );
}
