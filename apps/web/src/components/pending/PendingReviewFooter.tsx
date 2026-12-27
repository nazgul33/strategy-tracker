// The footer of the pending review (spec D17): per group what its ticks do, the totals, "Confirm checked (n)" ("Clear booked rows (n)" when
// the press only clears), and what else the press does.
// It stays at the bottom of the view. A group's shares are worded by its side ("bought +3 sh", "sold +2 sh"), so a sell day never reads as
// shares gained.
import { Fragment, useId, type ReactNode, type Ref } from 'react';
import type { Translate } from '../../errortext';
import { useT } from '../../i18n';
import { Button } from '../ui';
import { footerTotals, groupSummary } from './pendingOutcome';
import { signedCount, signedUsd } from './pendingReviewText';
import { pressBodies, type TickId } from './pendingTicks';
import type { ViewGroupWire } from './pendingViewTypes';

export interface PendingReviewFooterProps {
  groups: readonly ViewGroupWire[];
  on: ReadonlySet<TickId>;
  /** A group as a sentence names it. */
  nameOf: (g: ViewGroupWire) => string;
  /** The adapter's reason that keeps "Confirm checked" disabled; it is shown beside the button. */
  blocked: string | null;
  /** The view is reading or pressing. */
  busy: boolean;
  testIdPrefix: string;
  /** "Confirm checked" itself, for whoever hands focus back to it. */
  confirmRef?: Ref<HTMLButtonElement>;
  onConfirm: () => void;
}

const DIM = 'text-muted-foreground';

const counted = (t: Translate, key: string, n: number): string => (n === 1 ? t(`${key}One`) : t(key, { n }));

/** What the ticks of one group do, as the parts of its line (none when they change nothing), and its booked fills after the press. */
function groupParts(t: Translate, g: ViewGroupWire, on: ReadonlySet<TickId>): { parts: ReactNode[]; idle: string; after: number | null } {
  const s = groupSummary(g, on);
  const parts: ReactNode[] = [];
  if (s.books > 0) parts.push(<span className="text-positive">{counted(t, 'pendingView.foot.books', s.books)}</span>);
  if (s.deletes > 0) parts.push(<span className="text-destructive">{counted(t, 'pendingView.foot.deletes', s.deletes)}</span>);
  if (s.ib === null) {
    if (parts.length > 0) parts.push(t(g.side === 'sell' ? 'pendingView.foot.sold' : 'pendingView.foot.bought', { n: signedCount(s.netShares) }), signedUsd(s.amount));
  } else {
    if (s.ib.bought > 0) parts.push(t('pendingView.foot.bought', { n: s.ib.bought }));
    if (s.ib.sold > 0) parts.push(t('pendingView.foot.sold', { n: s.ib.sold }));
    if (s.ib.notFilled > 0) parts.push(counted(t, 'pendingView.foot.notFilled', s.ib.notFilled));
    if (s.ib.nothing) parts.push(t('pendingView.foot.nothing'));
  }
  return {
    parts,
    idle: t(s.ib !== null && s.ib.staysAssumed ? 'pendingView.foot.staysAssumed' : 'pendingView.foot.none'),
    // An assumed day has no booked fills to count before its settle.
    after: g.assumed === null && s.books + s.deletes > 0 ? s.after : null,
  };
}

export function PendingReviewFooter({ groups, on, nameOf, blocked, busy, testIdPrefix: p, confirmRef, onConfirm }: PendingReviewFooterProps) {
  const t = useT();
  const blockedId = useId();
  const totals = footerTotals(groups, on);
  // On when the press would send something: picks and keeps only add to a body that is sent anyway.
  const sends = pressBodies(groups, on, new Map(), new Set()).length > 0;
  const rest = [
    totals.cleared > 0 ? counted(t, 'pendingView.foot.cleared', totals.cleared) : null,
    totals.staysWaiting > 0 ? counted(t, 'pendingView.foot.staying', totals.staysWaiting) : null,
  ].filter((part): part is string => part !== null);

  return (
    <div
      data-testid={`${p}Foot`}
      className="sticky bottom-0 z-[2] grid grid-cols-1 items-center gap-x-4 gap-y-1 border-t border-border bg-card px-3 py-2.5 text-xs shadow-[0_-10px_18px_rgba(0,0,0,0.18)] min-[960px]:grid-cols-[minmax(0,1fr)_auto]"
    >
      {/* Many groups scroll inside the footer, so it never covers the lines it sums up; narrow, it keeps to a fifth of the screen. */}
      <div className="grid max-h-[20vh] gap-0.5 overflow-y-auto tabular-nums min-[960px]:max-h-[30vh]">
        {groups.map((g) => {
          const { parts, idle, after } = groupParts(t, g, on);
          return (
            <p key={`${g.runId}-${g.key}`} data-testid={`${p}FootGroup-${g.runId}-${g.key}`} className={parts.length === 0 ? DIM : ''}>
              <b className="font-semibold">{nameOf(g)}</b>
              {': '}
              {parts.length === 0
                ? idle
                : parts.map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 && ', '}
                      {part}
                    </Fragment>
                  ))}
              {after !== null && <span className={DIM}> · {t('pendingView.foot.after', { n: after })}</span>}
            </p>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-[960px]:row-span-2 min-[960px]:justify-end">
        {blocked !== null && (
          <span id={blockedId} data-testid={`${p}Blocked`} className="text-warning">
            {blocked}
          </span>
        )}
        <span data-testid={`${p}FootTotal`} aria-live="polite" className="whitespace-nowrap text-sm font-semibold tabular-nums">
          {t('pendingView.foot.total', { book: totals.book, delete: totals.delete })}
        </span>
        <Button
          ref={confirmRef}
          variant="primary"
          data-testid={`${p}Confirm`}
          disabled={busy || !sends || blocked !== null}
          aria-describedby={blocked === null ? undefined : blockedId}
          onClick={onConfirm}
        >
          {sends && totals.ticked === 0 ? t('pendingView.clear', { n: totals.cleared }) : t('pendingView.confirm', { n: totals.ticked })}
        </Button>
      </div>
      {(rest.length > 0 || totals.twice > 0) && (
        <p data-testid={`${p}FootRest`} className={`text-[11px] ${DIM}`}>
          {rest.join(' · ')}
          {totals.twice > 0 && (
            <>
              {rest.length > 0 && ' · '}
              <span data-testid={`${p}FootTwice`} className="text-warning">
                <span aria-hidden="true">⚠ </span>
                {counted(t, 'pendingView.foot.twice', totals.twice)}
              </span>
            </>
          )}
        </p>
      )}
    </div>
  );
}
