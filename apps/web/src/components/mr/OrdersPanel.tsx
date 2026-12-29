import { useState } from 'react';

import { api, ApiError } from '../../api';
import { useAsync, useRefreshOnFocus } from '../hooks';
import { PanelState } from '../NotificationsPanel';
import { MrDaysAllButton, MrDaysPager, useDayFold } from './DayGroups';
import { orderDays } from './orderDays';
import { MrOrderTable } from './OrderTable';
import { useRereadOnKey } from './useRereadOnKey';
import { Button, ErrorNote, Input, Modal, Select, Spinner } from '../ui';
import { useT } from '../../i18n';
import { errorText } from '../../errortext';
import { CANCEL_REASONS, enumLabelKey } from '../../viewmodels';

/** A closed run is a record: the server refuses an order cancel, so no Cancel action is offered. */
export function MrOrdersPanel({
  runId,
  runClosed = false,
  refreshKey,
}: {
  runId: number;
  runClosed?: boolean;
  /** A change re-reads the list silently, keeping what is open and shown. */
  refreshKey?: number;
}) {
  const t = useT();
  const [date, setDate] = useState('');
  // The day of a chosen date is open however the day groups are folded.
  const [dateFolded, setDateFolded] = useState(false);
  const { data, error, loading, reload } = useAsync(() => api.listOrders(runId), [runId]);
  useRereadOnKey(refreshKey, reload);
  // The morning job and Telegram change the orders while the page is open.
  useRefreshOnFocus(() => void reload());
  const days = orderDays(data ?? []);
  const fold = useDayFold(days.map((d) => d.date));
  const shownDays = date === '' ? days.slice(0, fold.shown) : days.filter((d) => d.date === date);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const chooseDate = (value: string) => {
    setDate(value);
    setDateFolded(false);
  };

  const submitCancel = async () => {
    if (cancelId === null) return;
    setBusy(true);
    setCancelError(null);
    try {
      await api.cancelOrder(runId, cancelId, reason);
      setCancelId(null);
      await reload();
    } catch (err) {
      // the run closed since the page was read: worded as the closed run, not as a failed cancel
      setCancelError(err instanceof ApiError && err.code === 'run-closed' ? errorText(err, t) : t('cancelFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('orderFilterDate')}
          <Input type="date" value={date} onChange={(e) => chooseDate(e.target.value)} />
        </label>
        {date !== '' && (
          <Button onClick={() => chooseDate('')}>{t('all')}</Button>
        )}
        {date === '' && days.length > 0 && (
          <div className="ml-auto">
            <MrDaysAllButton fold={fold} shownDates={shownDays.map((d) => d.date)} />
          </div>
        )}
      </div>
      {loading ? (
        <Spinner />
      ) : (
        <>
          {/* A failed re-read keeps the list it has, below the error. */}
          {error !== undefined && <PanelState error={error} onRetry={() => void reload()} />}
          {data !== undefined && (
            <>
              <MrOrderTable
                days={shownDays}
                isOpen={date === '' ? fold.isOpen : () => !dateFolded}
                onToggle={date === '' ? fold.toggle : () => setDateFolded((folded) => !folded)}
                onCancel={runClosed ? undefined : setCancelId}
              />
              {date === '' && <MrDaysPager fold={fold} all={days.length} />}
            </>
          )}
        </>
      )}
      {cancelId !== null && (
        <Modal title={t('cancelOrder')} onClose={() => setCancelId(null)} closeOnEscape={false}>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('orderColReason')}
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {CANCEL_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(enumLabelKey('cancelReason', r))}
                </option>
              ))}
            </Select>
          </label>
          {cancelError !== null && (
            <div className="mt-3">
              <ErrorNote message={cancelError} />
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setCancelId(null)}>{t('close')}</Button>
            <Button variant="danger" busy={busy} onClick={() => void submitCancel()}>
              {t('cancelOrder')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
