// IB run page: header with the status actions and the screenshot upload, the split-hold, expected-split, assumed-split, split-merge, assumed-days and
// waiting-fills banners, summary, today's orders and the Fills / Pending / Corrections / Cycles / Alerts tabs.
// The Pending tab holds both the days that run on assumed fills and the screenshot fills that wait to be confirmed; its count
// is the two added, and an upload that took rows in opens it.
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { RunStatus } from '../api';
import { ibApi } from '../api.ib';
import { IbClosedRecord } from '../components/ib/IbClosedRecord';
import { IbCorrectionsPanel } from '../components/ib/IbCorrectionsPanel';
import { IbExpectedSplitBanner } from '../components/ib/IbExpectedSplitBanner';
import { IbFillsPanel } from '../components/ib/IbFillsPanel';
import { IbHoldBanner } from '../components/ib/IbHoldBanner';
import { IbOrdersPanel } from '../components/ib/IbOrdersPanel';
import { IbPendingPanel } from '../components/ib/IbPendingPanel';
import { IbRunCyclesPanel } from '../components/ib/IbRunCyclesPanel';
import { IbSettingsModal } from '../components/ib/IbSettingsModal';
import { IbSplitBanner } from '../components/ib/IbSplitBanner';
import { IbSplitMergeBanner } from '../components/ib/IbSplitMergeBanner';
import { IbSplitMismatchLine } from '../components/ib/IbSplitMismatchLine';
import { IbSummary } from '../components/ib/IbSummary';
import { countText } from '../components/ib/ibAssumedText';
import { UploadDialog } from '../components/forms/UploadDialog';
import type { UploadCloseOutcome } from '../components/forms/UploadDialog';
import { useAsync } from '../components/hooks';
import { NotificationsPanel } from '../components/RunPanels';
import { Badge, Button, Card, ErrorNote, Modal, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { useStamp } from '../displayZone';
import { costPercentText } from '../format';
import { useT } from '../i18n';
import { enumLabelKey, runActions, runStatusTone } from '../viewmodels';

type Tab = 'fills' | 'pending' | 'corrections' | 'cycles' | 'alerts';

const TABS: { id: Tab; labelKey: string }[] = [
  { id: 'fills', labelKey: 'tabFills' },
  { id: 'pending', labelKey: 'tabPending' },
  { id: 'corrections', labelKey: 'ib.tabCorrections' },
  { id: 'cycles', labelKey: 'ib.tabCycles' },
  { id: 'alerts', labelKey: 'tabNotifications' },
];

export function IbRunPage({ id, initialTab }: { id: number; initialTab?: 'pending' }) {
  const t = useT();
  const stamp = useStamp();
  const { data, error, loading, reload } = useAsync(() => ibApi.getRun(id), [id]);
  const [tab, setTab] = useState<Tab>(initialTab ?? 'fills');
  const [panelKey, setPanelKey] = useState(0);
  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Closing always asks; pausing asks only when today's unsettled orders would be assumed.
  const [confirming, setConfirming] = useState<'close' | 'pause' | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const selectTab = (next: Tab) => {
    setTab(next);
    setPanelKey((k) => k + 1); // remount self-fetching panels so they re-read
    void reload();
  };

  // The banner's button: an open Pending tab stays as it is, with what it shows.
  const openPending = () => {
    if (tab !== 'pending') selectTab('pending');
  };

  // The banners stay busy until the run has been read again.
  const splitAnswered = (): Promise<void> => {
    setPanelKey((k) => k + 1); // the open tab may list the answer
    return reload();
  };

  // A resend or a fetched price logs a row: the open tab (the cycle view) lists it.
  const ordersChanged = splitAnswered;

  const setStatus = async (status: RunStatus) => {
    setBusyStatus(status);
    setActionError(null);
    try {
      await ibApi.setStatus(id, status);
      await reload();
    } catch (err) {
      setActionError(errorText(err, t, 'ibErr'));
    } finally {
      setBusyStatus(null);
    }
  };

  const pressStatus = (action: 'pause' | 'resume') => {
    if (action === 'pause' && ordersSentToday) setConfirming('pause');
    else void setStatus(action === 'pause' ? 'paused' : 'active');
  };

  const root = (content: ReactNode) => (
    <div data-testid="ib-run-page" data-run-id={id} className="space-y-4">
      {content}
    </div>
  );

  if (loading && !data) return root(<Spinner />);
  if (!data) {
    return root(
      error ? (
        <div className="flex items-center gap-3">
          <ErrorNote message={error} />
          <Button onClick={() => void reload()}>{t('retry')}</Button>
        </div>
      ) : (
        <Spinner />
      ),
    );
  }

  const { run } = data;
  const closed = run.status === 'closed';
  // The calendar's entry matters to the run only while it blocks the plan: a paused or closed run sends no orders either way.
  const expectedSplit = data.plan.blocked === 'split-expected' ? data.plan.expectedSplit : null;
  const ordersSentToday = data.warnDays.some((day) => day.date === data.today);
  // The days to settle and the screenshot fills to confirm are both on the Pending tab.
  const openCount = data.pendingCount + data.waitingCount;
  const actions = runActions(run.status).filter((action) => !(action === 'resume' && run.holdReason !== null));
  const panelProps = { runId: id, costPpm: data.cycle.costPpm, today: data.today, onChanged: () => void reload() };
  // The Telegram line about today's assumed take-profit invites the owner to type that fill, which is dated today; before the day's close (16:00, 13:00 on an early-close day) the server's default is the day before.
  const todayAssumed = (data.plan.early ?? []).some((e) => e.date === data.today && e.why === 'assumed');
  const fillsProps = {
    ...panelProps,
    fillDate: todayAssumed ? data.today : data.fillDate,
    warnDays: data.warnDays,
    early: data.plan.early,
    assumedDays: data.plan.assumedDays,
    orderDays: [
      { date: data.plan.date, orders: data.plan.orders },
      ...(data.plan.closePendingDay ? [{ date: data.plan.closePendingDay.date, orders: data.plan.closePendingDay.book ?? data.plan.closePendingDay.rows }] : []),
    ],
    settledByFills: data.settledByFills,
    takeProfitType: data.run.settings.takeProfitType,
  };

  return root(
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            {run.name}
            <span className="font-mono text-sm text-muted-foreground">{run.ticker}</span>
            <Badge tone={runStatusTone(run.status)}>{t(enumLabelKey('status', run.status))}</Badge>
          </h1>
          <p className="text-sm text-muted-foreground">
            {costPercentText(run.costPpm)} · {stamp(run.createdAt)}
          </p>
          <IbClosedRecord run={run} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions.map((action) =>
            action === 'close' ? (
              <Button key={action} variant="danger" disabled={busyStatus !== null} onClick={() => setConfirming('close')}>
                {t('actionClose')}
              </Button>
            ) : (
              <Button
                key={action}
                variant={action === 'pause' ? 'secondary' : 'primary'}
                busy={busyStatus === (action === 'pause' ? 'paused' : 'active')}
                disabled={busyStatus !== null}
                onClick={() => pressStatus(action)}
              >
                {t(action === 'pause' ? 'actionPause' : 'actionResume')}
              </Button>
            ),
          )}
          <Button data-testid="uploadScreenshot" variant="secondary" onClick={() => setUploadOpen(true)}>
            {t('upload.title')}
          </Button>
          {run.status !== 'closed' && <Button onClick={() => setShowSettings(true)}>{t('ib.settings')}</Button>}
        </div>
      </div>

      {actionError !== null && <ErrorNote message={actionError} />}

      <IbHoldBanner run={run} hold={data.splitHold} books={data.books} today={data.today} onChanged={splitAnswered} />
      <IbExpectedSplitBanner runId={id} today={data.today} expected={expectedSplit} books={data.books} lastClose={data.lastClose} onChanged={splitAnswered} />
      <IbSplitBanner runId={id} splits={data.plan.assumedSplits} block={data.plan.splitBlock} today={data.today} lastClose={data.lastClose?.close ?? null} closed={closed} onChanged={splitAnswered} />
      {!closed && <IbSplitMergeBanner runId={id} block={data.plan.splitBlock} onChanged={splitAnswered} />}
      <IbSplitMismatchLine mismatches={data.plan.splitMismatches} />
      {data.pendingCount > 0 && (
        <div data-testid="ibAssumedBanner" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm">{countText(t, 'ib.assumed.banner', data.pendingCount)}</p>
          <Button onClick={openPending}>{t('ib.assumed.bannerOpen')}</Button>
        </div>
      )}

      {data.waitingCount > 0 && (
        <div data-testid="ibWaitingBanner" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <p className="text-sm">{countText(t, 'ib.waiting.banner', data.waitingCount)}</p>
          <Button onClick={openPending}>{t('ib.assumed.bannerOpen')}</Button>
        </div>
      )}

      <Card>
        <IbSummary detail={data} onChanged={() => void reload()} />
      </Card>
      <Card>
        <IbOrdersPanel detail={data} onChanged={ordersChanged} />
      </Card>

      <div className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`ibTab-${item.id}`}
            onClick={() => selectTab(item.id)}
            className={`rounded px-3 py-1.5 text-sm font-medium ${
              tab === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
            }`}
          >
            {item.id === 'pending' && openCount > 0 ? t('ib.tabPendingCount', { n: openCount }) : t(item.labelKey)}
          </button>
        ))}
      </div>

      <Card>
        {tab === 'fills' && <IbFillsPanel key={`f${panelKey}`} {...fillsProps} />}
        {tab === 'pending' && <IbPendingPanel key={`p${panelKey}`} runId={id} detail={data} onChanged={panelProps.onChanged} />}
        {tab === 'corrections' && <IbCorrectionsPanel
            key={`c${panelKey}`}
            {...panelProps}
            onChanged={() => reload()}
            cashAdjustable={data.cashAdjustable}
            closed={closed}
            cycleStart={data.cycle.startDate}
            expectedSplit={expectedSplit}
          />}
        {tab === 'cycles' && <IbRunCyclesPanel key={`y${panelKey}`} runId={id} status={run.status} onOpenPending={openPending} />}
        {tab === 'alerts' && <NotificationsPanel key={`n${panelKey}`} runId={id} />}
      </Card>

      {confirming !== null && (
        <Modal
          title={t(confirming === 'close' ? 'actionClose' : 'actionPause')}
          onClose={() => setConfirming(null)}
          dismissible={busyStatus === null}
        >
          <div className="mb-4 space-y-2 text-sm">
            {confirming === 'close' && <p>{t('confirmClose')}</p>}
            {confirming === 'close' && <p>{t('ib.closeFreezes')}</p>}
            {ordersSentToday && <p>{t('ib.closeAssumes')}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button disabled={busyStatus !== null} onClick={() => setConfirming(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant={confirming === 'close' ? 'danger' : 'primary'}
              busy={busyStatus === (confirming === 'close' ? 'closed' : 'paused')}
              onClick={() => {
                void setStatus(confirming === 'close' ? 'closed' : 'paused').then(() => setConfirming(null));
              }}
            >
              {t('confirm')}
            </Button>
          </div>
        </Modal>
      )}

      {uploadOpen && (
        <UploadDialog
          target={{ runId: id }}
          onClose={({ uploaded, goToPending }: UploadCloseOutcome) => {
            setUploadOpen(false);
            if (uploaded) selectTab(goToPending ? 'pending' : tab);
          }}
        />
      )}

      {showSettings && <IbSettingsModal run={run} cycleSplits={data.cycle.splits} onClose={() => setShowSettings(false)} onSaved={() => void reload()} />}
    </>,
  );
}
