// Runs list: filter by status (Active by default), trigger the morning job,
// create a run, and pause/resume/close runs in bulk via row checkboxes.
import { useMemo, useState } from 'react';

import { api } from '../api';
import type { RunStatus } from '../api';
import type { FailedRunDto, NoOrdersRunDto } from '../api.splitpause.types';
import { MrCreateRunForm } from '../components/mr/CreateRunForm';
import { useAsync } from '../components/hooks';
import { SystemNotices } from '../components/SystemNotices';
import { TodayAnswerGroups } from '../components/TodayAnswerNote';
import { Button, Card, EmptyNote, ErrorNote, Modal, Select, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { RUN_STATUSES, bulkPlan, enumLabelKey } from '../viewmodels';
import { MrRunsBulkBar } from './MrRunsBulkBar';
import { MrRunsTable } from './MrRunsTable';

export function MrRunsPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.listRuns(), []);
  const [filter, setFilter] = useState<string>('active');
  const [showNew, setShowNew] = useState(false);
  const [triggerBusy, setTriggerBusy] = useState(false);
  const [triggerResult, setTriggerResult] = useState<string | null>(null);
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  // The runs the last bulk Resume left paused, their split not being answered, those it could not resume, and those it resumed with no orders.
  const [bulkRefused, setBulkRefused] = useState<FailedRunDto[]>([]);
  const [bulkFailed, setBulkFailed] = useState<FailedRunDto[]>([]);
  const [bulkNoOrders, setBulkNoOrders] = useState<NoOrdersRunDto[]>([]);
  const [showBulkClose, setShowBulkClose] = useState(false);
  const [noticesKey, setNoticesKey] = useState(0);

  const runs = useMemo(
    () => (data ?? []).filter((r) => filter === 'all' || r.status === filter),
    [data, filter],
  );

  // Only *visible* selected rows are planned: ids that left the current filter
  // (or left the world) can never be sent to the bulk endpoint.
  const plan = useMemo(
    () => bulkPlan(runs.filter((r) => selected.has(r.id)).map((r) => ({ id: r.id, status: r.status }))),
    [runs, selected],
  );
  const allVisibleSelected = runs.length > 0 && runs.every((r) => selected.has(r.id));

  // Any list-refreshing action invalidates the selection (statuses may have
  // moved, rows may have left the filter), so every reload-completing action
  // clears it.
  const changeFilter = (value: string) => {
    setFilter(value);
    setSelected(new Set());
  };

  const toggleAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      const deselect = runs.length > 0 && runs.every((r) => prev.has(r.id));
      for (const r of runs) {
        if (deselect) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  };

  const toggleRow = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const triggerMorning = async () => {
    setTriggerBusy(true);
    setTriggerResult(null);
    setTriggerError(null);
    try {
      setTriggerResult(await api.triggerMorning());
      setSelected(new Set());
      await reload();
    } catch (err) {
      setTriggerError(errorText(err, t, 'triggerErr'));
    } finally {
      setTriggerBusy(false);
      setNoticesKey((k) => k + 1);
    }
  };

  const runBulk = async (ids: number[], status: RunStatus) => {
    setBulkBusy(true);
    setBulkResult(null);
    setBulkError(null);
    setBulkRefused([]);
    setBulkFailed([]);
    setBulkNoOrders([]);
    try {
      const { updated, refused, failed, noOrders } = await api.bulkSetRunStatus(ids, status);
      setSelected(new Set());
      await reload();
      setBulkResult(t(updated === 1 ? 'bulkDoneOne' : 'bulkDone', { count: updated }));
      setBulkRefused(refused);
      setBulkFailed(failed);
      setBulkNoOrders(noOrders);
    } catch (err) {
      setBulkError(errorText(err, t));
    } finally {
      setBulkBusy(false);
    }
  };

  const namesLine = (key: string, list: FailedRunDto[]) =>
    t(list.length === 1 ? `${key}One` : key, { count: list.length, names: list.map((r) => r.name).join(', ') });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('runsTitle')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={t('runFilterStatus')} value={filter} onChange={(e) => changeFilter(e.target.value)}>
            <option value="all">{t('allStatuses')}</option>
            {RUN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(enumLabelKey('status', s))}
              </option>
            ))}
          </Select>
          <Button busy={triggerBusy} onClick={() => void triggerMorning()}>
            {t('triggerMorning')}
          </Button>
          <Button variant="primary" onClick={() => setShowNew(true)}>
            {t('runNew')}
          </Button>
        </div>
      </div>

      {triggerResult !== null && (
        <div role="status" className="rounded border border-primary/40 bg-primary/10 px-3 py-2 text-sm text-primary">
          {t('triggerMorningResult', { result: triggerResult })}
        </div>
      )}
      {triggerError !== null && <ErrorNote message={triggerError} />}
      {bulkResult !== null && (
        <div role="status" className="rounded border border-primary/40 bg-primary/10 px-3 py-2 text-sm text-primary">
          {bulkResult}
        </div>
      )}
      {bulkRefused.length > 0 && (
        <p data-testid="bulkRefused" role="status" className="text-sm text-warning">
          {namesLine('splitPause.bulkRefused', bulkRefused)}
        </p>
      )}
      {bulkFailed.length > 0 && (
        <p data-testid="bulkFailed" role="status" className="text-sm text-warning">
          {namesLine('splitPause.bulkFailed', bulkFailed)}
        </p>
      )}
      <TodayAnswerGroups runs={bulkNoOrders} />
      {bulkError !== null && <ErrorNote message={bulkError} />}

      {selected.size > 0 && (
        <MrRunsBulkBar
          count={selected.size}
          plan={plan}
          busy={bulkBusy}
          onRun={(ids, status) => void runBulk(ids, status)}
          onAskClose={() => setShowBulkClose(true)}
        />
      )}

      <Card>
        {loading ? (
          <Spinner />
        ) : error ? (
          <div className="flex items-center gap-3">
            <ErrorNote message={error} />
            <Button onClick={() => void reload()}>{t('retry')}</Button>
          </div>
        ) : data?.length && runs.length === 0 ? (
          <EmptyNote>
            <p className="mb-2">{t('runEmptyFilter')}</p>
            <Button onClick={() => changeFilter('all')}>{t('runShowAll', { count: data.length })}</Button>
          </EmptyNote>
        ) : runs.length === 0 ? (
          <EmptyNote>{t('runEmpty')}</EmptyNote>
        ) : (
          <MrRunsTable
            runs={runs}
            selected={selected}
            allVisibleSelected={allVisibleSelected}
            onToggleAll={toggleAllVisible}
            onToggleRow={toggleRow}
          />
        )}
      </Card>

      <SystemNotices key={noticesKey} />

      {showNew && (
        <Modal title={t('runNew')} onClose={() => setShowNew(false)} closeOnEscape={false}>
          <MrCreateRunForm
            onCreated={() => {
              setShowNew(false);
              setSelected(new Set());
              void reload();
            }}
            onCancel={() => setShowNew(false)}
          />
        </Modal>
      )}

      {showBulkClose && (
        <Modal title={t('bulkClose')} onClose={() => setShowBulkClose(false)}>
          <p className="mb-4 text-sm">{t('bulkCloseConfirm', { count: plan.close.length })}</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setShowBulkClose(false)}>{t('cancel')}</Button>
            <Button
              variant="danger"
              busy={bulkBusy}
              onClick={() => {
                setShowBulkClose(false);
                void runBulk(plan.close, 'closed');
              }}
            >
              {t('confirm')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
