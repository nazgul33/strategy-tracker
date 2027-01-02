// What the orders card says of a day's voided lists: while no new list stands, why they are void, what to cancel and what comes next; once one
// does, what it replaces, as the head of its Telegram message says it.
import type { IbDayCancelDto, IbFixedDayDto } from '../../api.ib.types';
import type { RunStatus } from '../../api.types';
import type { RunPauseCauseDto } from '../../api.splitpause.types';
import { ET } from '../../format';
import { useT } from '../../i18n';
import { CancelOrders, OrderLines } from '../SplitPauseParts';

interface VoidedProps {
  cancelled: NonNullable<IbFixedDayDto['cancelled']>;
  /** The day's own orders are none; `dayCancel` speaks for all the voided lists while it stands. */
  noneSent: boolean;
  /** Null after the day's close. */
  dayCancel: IbDayCancelDto | null;
  run: { status: RunStatus; pauseCause?: RunPauseCauseDto };
  /** The split banner stands at the top of the page, with the orders in it. */
  banner: boolean;
  /** The run may be older than what was just done: what comes next is not said. */
  stale: boolean;
}

export function IbVoidedDayNote({ cancelled, noneSent, dayCancel, run, banner, stale }: VoidedProps) {
  const t = useT();
  const list = dayCancel !== null && dayCancel.replacesAt === null ? dayCancel : null;
  if (list === null ? noneSent : !list.unreadable && list.orders.length === 0) {
    return (
      <p data-testid="ibCancelledNone" role="status" className="text-sm text-warning">
        {t('ib.cancelled.none')}
      </p>
    );
  }
  const next = cancelled.cause === 'pause' ? 'pause' : list?.fillToday ? 'fill' : run.status === 'paused' ? 'resume' : 'maybe';
  return (
    <div className="space-y-1">
      <p data-testid="ibCancelled" role="status" className="text-sm text-warning">
        {t(`ib.cancelled.${cancelled.cause}`)}
      </p>
      {banner && list !== null && list.orders.length > 0 && (
        <p data-testid="ibCancelledAbove" className="text-sm">
          {t('ib.cancelled.above')}
        </p>
      )}
      {!banner && <CancelOrders list={list} />}
      {run.status !== 'closed' && !stale && (
        <p data-testid="ibCancelledNext" className="text-sm">
          {t(`ib.cancelled.next.${next}`)}
          {/* a run still paused is sent nothing tomorrow: the banner says it waits for his Resume */}
          {next === 'fill' && run.status === 'active' && ` ${t('ib.cancelled.next.fillThen')}`}
        </p>
      )}
    </div>
  );
}

/** `noOrders`: the new list is empty. */
export function IbAgainNote({ dayCancel, noOrders }: { dayCancel: IbDayCancelDto; noOrders: boolean }) {
  const t = useT();
  const time = `${dayCancel.replacesAt} ${ET}`;
  const line = (key: string, params?: Record<string, string>) => <p className="text-sm">{t(key, params)}</p>;
  let body;
  if (dayCancel.same) {
    body = (
      <>
        {line('ib.again.same', { time })}
        {!noOrders && line('ib.again.filledSame')}
      </>
    );
  } else {
    const listed = dayCancel.orders.length > 0;
    body = (
      <>
        {line('ib.again.head', { time })}
        {dayCancel.unreadable && line('splitPause.cancel.unreadable')}
        {listed && (
          <>
            {line('ib.again.cancel')}
            <OrderLines orders={dayCancel.orders} />
          </>
        )}
        {(listed || dayCancel.unreadable) && line('ib.again.filled')}
      </>
    );
  }
  return (
    <div data-testid="ibAgain" role="status" className="space-y-1">
      {body}
    </div>
  );
}
