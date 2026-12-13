// The warning before a write ends an IB cycle: what ends, the days whose assumed fills are booked with it, Accept or Cancel.
import { prevTradingDay } from '@st/calendar';
import { useState } from 'react';
import { type IbCycleEndDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { cycleEndDayText } from './cycleEndText';
import { alsoFillsOf, type IbAlsoOffer, type IbAlsoPick, type IbAlsoRow } from './ibAlsoFills';
import { IbCycleEndFills } from './IbCycleEndFills';

export function IbCycleEndDialog({
  end,
  onAccept,
  onCancel,
  busy = false,
  changed = false,
  fills,
}: {
  end: IbCycleEndDto;
  /** `also`: the day's other fills the owner typed, to be booked with the write. */
  onAccept: (also?: IbAlsoPick) => void;
  onCancel: () => void;
  busy?: boolean;
  /** The run changed since the warning the owner accepted: this is what the end books now. */
  changed?: boolean;
  /**
   * Offered when the write can book the day's other fills with the sale (a typed fill's add): its day, the take-profit type of the run and the rows to
   * start from. Not shown when the write's day is not the day before the end, nor for a write that moves later fills (`end.later`).
   */
  fills?: IbAlsoOffer;
}) {
  const t = useT();
  const [rows, setRows] = useState<IbAlsoRow[]>(fills?.initial ?? []);
  const [error, setError] = useState<string | null>(null);
  const day = isoDate(prevTradingDay(end.endsOn));
  // The rows are dated the write's day: offered only when that is the day before the end (a back-dated write can end the cycle on a later morning).
  const offered = fills !== undefined && fills.day === day && (end.later === undefined || end.later.length === 0);
  const accept = () => {
    if (!offered || rows.length === 0) return onAccept();
    const checked = alsoFillsOf(t, rows, day, fills.takeProfitType);
    if ('error' in checked) return setError(checked.error);
    setError(null);
    onAccept(checked.value);
  };
  return (
    <Modal title={t('ib.cycleEnd.title', { seq: end.seq })} onClose={onCancel} closeOnEscape={false} dismissible={!busy}>
      <div data-testid="ibCycleEnd" className="space-y-3">
        {changed && (
          <p data-testid="ibCycleEndChanged" className="text-sm font-medium">
            {t('ib.cycleEnd.changed')}
          </p>
        )}
        <p className="text-sm">{t('ib.cycleEnd.body', { seq: end.seq, date: isoDate(end.endsOn) })}</p>
        {end.book.length > 0 && (
          <>
            <p className="text-sm">{t('ib.cycleEnd.booksHead', { seq: end.seq })}</p>
            <ul data-testid="ibCycleEndBook" className="space-y-1 text-sm tabular-nums">
              {end.book.map((day) => (
                <li key={day.date} data-testid={`ibCycleEndDay-${day.date}`}>
                  {cycleEndDayText(t, day)}
                </li>
              ))}
            </ul>
          </>
        )}
        {end.leaves.length > 0 && (
          <p data-testid="ibCycleEndLeaves" className="text-sm">
            {t('ib.cycleEnd.leaves', { dates: end.leaves.map(isoDate).join(', '), seq: end.seq })}
          </p>
        )}
        {end.later !== undefined && end.later.length > 0 && (
          <p data-testid="ibCycleEndLater" className="text-sm">
            {t('ib.cycleEnd.later', { n: end.later.length, date: isoDate(end.endsOn), next: end.seq + 1 })}
          </p>
        )}
        <p data-testid="ibCycleEndSameDay" className="text-sm">
          {t('ib.cycleEnd.sameDay', { date: day, seq: end.seq })}
        </p>
        {offered && (
          <IbCycleEndFills
            rows={rows}
            takeProfitType={fills.takeProfitType}
            day={day}
            seq={end.seq}
            error={error}
            onChange={(next) => {
              setError(null);
              setRows(next);
            }}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" data-testid="ibCycleEndAccept" busy={busy} onClick={accept}>
            {t('ib.cycleEnd.accept')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
