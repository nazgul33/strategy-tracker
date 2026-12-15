// The rows only an IB day has (spec D7, D8, D14): the "Nothing filled" box that ends an assumed day, and, on a day with screenshot rows, the
// assumed orders those rows replaced, greyed and with no box.
import { useId } from 'react';
import { useT } from '../../i18n';
import { nothingOutcome } from './pendingOutcome';
import { CARD, LINE_GRID, LINE_RULE, MIDDLE, ReviewOutcome, ReviewRefusal, STRIP } from './PendingReviewLine';
import { isOwnClick, LEFT_TINT, OrderCell, ReviewVerb, sideGrid, sideTint, SourceMark } from './PendingReviewSide';
import { handOnlyText, orderWords, outcomeTone, sideWord } from './pendingReviewText';
import { assumedOrderTicked, NOTHING_KEY, tickId, type TickId } from './pendingTicks';
import type { RefusedKeyWire, ReplacedOrderWire, ViewGroupWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

export interface ReviewNothingProps {
  group: ViewGroupWire;
  on: ReadonlySet<TickId>;
  onBox: (id: TickId, value: boolean) => void;
  adapter: ReviewAdapter;
  refusal?: RefusedKeyWire;
  heldBy?: string | null;
  narrow: boolean;
  busy: boolean;
}

/**
 * "Nothing filled": the last row of an assumed day. Ticking it unticks the day's orders, and ticking an order unticks it. Narrow, it is a card
 * like the lines above it: its strip, which is empty while an order is ticked (the row then has nothing to say), over its row with "TAKE".
 */
export function ReviewNothing({ group, on, onBox, adapter, refusal, heldBy, narrow, busy }: ReviewNothingProps) {
  const t = useT();
  const uid = useId();
  if (group.assumed === null) return null;
  const p = adapter.testIdPrefix;
  const id = tickId(group, NOTHING_KEY);
  const checked = on.has(id);
  const outcome = nothingOutcome(checked, assumedOrderTicked(group, on));
  const reason = group.assumed.nothing.handOnly === null ? null : handOnlyText(t, group.assumed.nothing.handOnly);
  const [labelId, outId, whyId] = [`${uid}l`, `${uid}o`, `${uid}w`];
  const describedBy = [outcome === null ? '' : outId, reason === null ? '' : whyId].filter((part) => part !== '').join(' ');

  const side = (
    <div
      data-testid={`${p}Side-${id}`}
      data-place="left"
      data-on={checked || undefined}
      className={`${sideGrid('left', narrow, true)} py-1.5 text-xs ${narrow ? '' : 'min-h-9'} ${sideTint('left', checked, !busy, narrow)}`}
      onClick={(e) => {
        if (!busy && !isOwnClick(e)) onBox(id, !checked);
      }}
    >
      <input
        type="checkbox"
        data-testid={`${p}Box-${id}`}
        className="h-3.5 w-3.5 cursor-pointer accent-positive disabled:cursor-not-allowed disabled:opacity-50"
        checked={checked}
        disabled={busy}
        aria-label={t('pendingView.aria.nothingFilled', { date: group.day })}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        onChange={(e) => onBox(id, e.target.checked)}
      />
      {narrow && <ReviewVerb place="left" testId={`${p}Verb-${id}`} />}
      <span id={labelId} className={`${narrow ? 'col-span-4' : 'col-span-5'} font-medium`}>
        {t('pendingView.ib.nothingFilled')}
      </span>
      {reason !== null && (
        <span id={whyId} data-testid={`${p}Why-${id}`} className="col-span-5 col-start-2 text-[11px] text-muted-foreground">
          {reason}
        </span>
      )}
    </div>
  );
  const out = outcome === null ? null : <ReviewOutcome id={outId} testId={`${p}Out-${id}`} text={t(`pendingView.out.${outcome}`)} tone={outcomeTone(outcome, false)} />;

  return (
    <div role="group" aria-labelledby={labelId} data-testid={`${p}Line-${id}`} className={narrow ? CARD : `${LINE_GRID} ${LINE_RULE}`}>
      {narrow ? (
        <>
          <div data-testid={`${p}Strip-${id}`} className={`${STRIP} min-h-[23px]`}>
            {/* No kind to show: the outcome keeps to the right, where the other strips have theirs. */}
            <span />
            {out}
          </div>
          {side}
        </>
      ) : (
        <>
          {side}
          <div className={MIDDLE}>{out}</div>
          <div />
        </>
      )}
      {refusal !== undefined && <ReviewRefusal refusal={refusal} heldBy={heldBy} lineKey={id} adapter={adapter} />}
    </div>
  );
}

/** The assumed orders of a day with screenshot rows: the ones assumed filled that no row shows (a warning), then every order the rows replaced. */
export function ReviewReplaced({ group, adapter, narrow }: { group: ViewGroupWire; adapter: ReviewAdapter; narrow: boolean }) {
  const t = useT();
  const p = adapter.testIdPrefix;
  const gid = `${group.runId}-${group.key}`;
  const named = (o: ReplacedOrderWire) => t('pendingView.fillOrder', { side: sideWord(t, o.side), shares: o.shares, order: orderWords(t, o) });
  const num = 'justify-self-end tabular-nums';
  return (
    <>
      {group.unmatched.length > 0 && (
        <p data-testid={`${p}Unmatched-${gid}`} className={`${LINE_RULE} px-3 py-1.5 text-xs text-warning`}>
          {t('ib.pendingRows.unmatched', { list: group.unmatched.map(named).join(', ') })}
        </p>
      )}
      {group.replaced.length > 0 && (
        <div data-testid={`${p}Replaced-${gid}`}>
          <p data-part="caption" className={`${LINE_RULE} px-3 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground`}>
            {t('pendingView.ib.replaced')}
          </p>
          {group.replaced.map((o, i) => {
            const was = (
              <span data-part="was" className="text-[10.5px] text-muted-foreground">
                {t(o.filled ? 'pendingView.ib.assumedFilledReplaced' : 'pendingView.ib.assumedNotFilledReplaced')}
              </span>
            );
            return (
              <div key={i} data-part="order" className={`${narrow ? '' : LINE_GRID} ${LINE_RULE} opacity-50`}>
                <div className={`${sideGrid('left', narrow, true)} py-1 text-xs ${LEFT_TINT}`}>
                  <span />
                  <span className="flex min-w-0 items-center">
                    <SourceMark text={t('pendingView.ib.assumedBadge')} kind="assumed" />
                  </span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                    <OrderCell side={o.side} words={orderWords(t, o)} />
                  </span>
                  <span className={num}>{o.shares}</span>
                  <span className={num}>—</span>
                  <span className={num}>—</span>
                  {narrow && <span className="col-span-5 col-start-2">{was}</span>}
                </div>
                {!narrow && (
                  <>
                    <div className={MIDDLE}>{was}</div>
                    <div />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
