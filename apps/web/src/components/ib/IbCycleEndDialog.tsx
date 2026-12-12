// The warning before a write ends an IB cycle: what ends, the days whose assumed fills are booked with it, Accept or Cancel.
import { prevTradingDay } from '@st/calendar';
import { type IbCycleEndDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { cycleEndDayText } from './cycleEndText';

export function IbCycleEndDialog({
  end,
  onAccept,
  onCancel,
  busy = false,
  changed = false,
}: {
  end: IbCycleEndDto;
  onAccept: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** The run changed since the warning the owner accepted: this is what the end books now. */
  changed?: boolean;
}) {
  const t = useT();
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
          {t('ib.cycleEnd.sameDay', { date: isoDate(prevTradingDay(end.endsOn)), seq: end.seq })}
        </p>
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button variant="primary" data-testid="ibCycleEndAccept" busy={busy} onClick={onAccept}>
            {t('ib.cycleEnd.accept')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
