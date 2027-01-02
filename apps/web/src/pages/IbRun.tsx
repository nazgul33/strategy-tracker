// IB run page: header with the status actions and the screenshot upload, the split-hold, price-jump, expected-split, assumed-split, split-merge, assumed-days and
// waiting-fills banners, summary, today's orders and the Fills / Pending / Corrections / Cycles / Alerts tabs.
// The Pending tab holds both the days that run on assumed fills and the screenshot fills that wait to be confirmed; its count
// is the two added, and an upload that took rows in opens it.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { RunStatus } from '../api';
import { ibApi } from '../api.ib';
import { BrokerPanel } from '../components/broker/BrokerPanel';
import { useRunBroker } from '../components/broker/useRunBroker';
import { IbCorrectionsPanel } from '../components/ib/IbCorrectionsPanel';
import { IbExpectedSplitBanner } from '../components/ib/IbExpectedSplitBanner';
import { IbFillsPanel } from '../components/ib/IbFillsPanel';
import { IbHoldBanner } from '../components/ib/IbHoldBanner';
import { IbJumpBanner } from '../components/ib/IbJumpBanner';
import { IbOrdersPanel } from '../components/ib/IbOrdersPanel';
import { IbPendingBanners } from '../components/ib/IbPendingBanners';
import { IbPendingPanel } from '../components/ib/IbPendingPanel';
import { IbRunHeader } from '../components/ib/IbRunHeader';
import { IbRunCyclesPanel } from '../components/ib/IbRunCyclesPanel';
import { IbSettingsModal } from '../components/ib/IbSettingsModal';
import { IbSplitBanner } from '../components/ib/IbSplitBanner';
import { IbSplitMergeBanner } from '../components/ib/IbSplitMergeBanner';
import { IbSplitMismatchLine } from '../components/ib/IbSplitMismatchLine';
import { IbStatusConfirmModal } from '../components/ib/IbStatusConfirmModal';
import { IbSummary } from '../components/ib/IbSummary';
import { fixedOrders } from '../components/ib/ibText';
import { UploadDialog } from '../components/forms/UploadDialog';
import type { UploadCloseOutcome } from '../components/forms/UploadDialog';
import { useAsync, useMounted, useRefreshOnFocus, useRereadRun } from '../components/hooks';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { bannerOwnsResume } from '../components/SplitPauseParts';
import { RunSplitNote, type SplitNote } from '../components/TodayAnswerNote';
import { Button, Card, ErrorNote, Spinner } from '../components/ui';
import { ApiError } from '../api';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { runActions } from '../viewmodels';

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
  const { data, error, loading, reload } = useAsync(() => ibApi.getRun(id), [id]);
  // the IB banners read nothing of their own, so none is keyed: a remount would wipe what a refused press said
  useRefreshOnFocus(() => void reload());
  const { rereading, reread: rereadAfterPress } = useRereadRun(reload);
  // A press's read may have failed: until a good read, the banners show nothing that the press may have done.
  const [doubted, setDoubted] = useState(false);
  const reread = useCallback(() => {
    setDoubted(true);
    return rereadAfterPress();
  }, [rereadAfterPress]);
  useEffect(() => {
    if (!rereading && error === undefined) setDoubted(false);
  }, [rereading, error]);
  // An account run (its fills come from a broker account) has the Broker card and no screenshot upload.
  const { broker, reload: reloadBroker } = useRunBroker(id);
  const [tab, setTab] = useState<Tab>(initialTab ?? 'fills');
  const [panelKey, setPanelKey] = useState(0);
  const [pendingKey, setPendingKey] = useState(0);
  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // What became of the last split answer or Resume: held here, because the banners that ask are remounted by an answer.
  const [splitNote, setSplitNote] = useState<SplitNote | null>(null);
  // Closing always asks; pausing asks only when it would void today's orders or today's unsettled orders would be assumed.
  const [confirming, setConfirming] = useState<'close' | 'pause' | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const mounted = useMounted();
  const pendingTabRef = useRef<HTMLButtonElement>(null);

  // A tab press reads the run alone: the split banners keep what they show. After a write pass `reread`.
  const selectTab = (next: Tab, read = reload) => {
    setTab(next);
    setPanelKey((k) => k + 1); // remount self-fetching panels so they re-read
    void read();
  };

  // The banner's button: an open Pending tab stays as it is, with what it shows. Either way the tab button comes to the
  // top of the view, under the sticky page header (`scroll-mt-28`), and takes focus.
  const openPending = () => {
    if (tab !== 'pending') selectTab('pending');
    pendingTabRef.current?.scrollIntoView({ block: 'start' });
    pendingTabRef.current?.focus({ preventScroll: true });
  };

  // The banners stay busy until the run has been read again.
  const splitAnswered = (): Promise<void> => {
    setPanelKey((k) => k + 1); // the open tab may list the answer
    return reread();
  };

  // A resend logs a row: the open tab (the cycle view) lists it.
  const ordersChanged = splitAnswered;

  /** A read of the run for a reason of the page's own: the open Pending tab reads its view again, in place. */
  const reloadOwn = (): Promise<void> => {
    setPendingKey((k) => k + 1);
    return reread();
  };

  const setStatus = async (status: RunStatus) => {
    setBusyStatus(status);
    setActionError(null);
    setSplitNote(null);
    try {
      const answer = await ibApi.setStatus(id, status);
      if (answer) setSplitNote({ today: answer });
      await reloadOwn();
    } catch (err) {
      setActionError(errorText(err, t, 'ibErr', data?.run.ticker));
      // A 409 says the run is not what the page shows (a split to answer, a status changed elsewhere): read it again.
      if (err instanceof ApiError && err.status === 409) await reloadOwn();
    } finally {
      setBusyStatus(null);
    }
  };

  const pressStatus = (action: 'pause' | 'resume') => {
    if (action === 'pause' && (pauseVoids || ordersSentToday)) setConfirming('pause');
    else void setStatus(action === 'pause' ? 'paused' : 'active');
  };

  const root = (content: ReactNode) => (
    <div data-testid="ib-run-page" data-run-id={id} className="space-y-4">
      {content}
    </div>
  );

  // also shown over the run when a read of it failed
  const readError = error !== undefined && (
    <div data-testid="runReadError" className="flex items-center gap-3">
      <ErrorNote message={error} />
      <Button onClick={() => void reload()}>{t('retry')}</Button>
    </div>
  );
  if (loading && !data) return root(<Spinner />);
  if (!data) return root(readError || <Spinner />);

  const { run } = data;
  const closed = run.status === 'closed';
  const stale = rereading || (doubted && error !== undefined);
  // the older run's orders to cancel may no longer be the ones to cancel
  const shown = stale && data.dayCancel?.replacesAt === null ? { ...data, dayCancel: null } : data;
  // a replaced list with no order is not one to cancel
  const replaced = data.dayCancel && (data.dayCancel.unreadable || data.dayCancel.orders.length > 0) ? data.dayCancel.replacesAt : null;
  const resumeInBanner = bannerOwnsResume(run, data.splitHold);
  // The card below names the Resume above only while the banner shows one; an asked split has none.
  const resumeAbove = resumeInBanner && !stale && data.splitHold?.question !== true && data.books?.shares !== 0
    ? { answersDay: run.pauseCause === 'split' ? (data.splitHold?.effectiveOn ?? null) : null }
    : null;
  // The calendar's entry matters to the run only while it blocks the plan: a paused or closed run sends no orders either way.
  const expectedSplit = data.plan.blocked === 'split-expected' ? data.plan.expectedSplit : null;
  const ordersSentToday = data.warnDays.some((day) => day.date === data.today);
  // The server's rule for a pause that cancels the day (`setIbStatus`): the fixed day is today until its close. A day with no order has nothing to void.
  const pauseVoids = data.fixed !== null && data.fixed.date === data.today && data.fixed.cancelled === null && data.fixed.parts.length > 0 && fixedOrders(data)?.length !== 0;
  // The days to settle and the screenshot fills to confirm are both on the Pending tab.
  const openCount = data.pendingCount + data.waitingCount;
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
      // What was sent for the order day, also when cancelled since; the plan's while nothing readable is fixed.
      { date: data.plan.date, orders: fixedOrders(data) ?? data.plan.orders },
      ...(data.plan.closePendingDay ? [{ date: data.plan.closePendingDay.date, orders: data.plan.closePendingDay.book ?? data.plan.closePendingDay.rows }] : []),
    ],
    settledByFills: data.settledByFills,
    takeProfitType: data.run.settings.takeProfitType,
  };

  return root(
    <>
      <IbRunHeader
        run={run}
        actions={runActions(run.status).filter((action) => !(action === 'resume' && resumeInBanner))}
        busyStatus={busyStatus}
        onAskClose={() => setConfirming('close')}
        onPressStatus={pressStatus}
        onUpload={broker === null ? () => setUploadOpen(true) : undefined}
        onSettings={() => setShowSettings(true)}
      />

      {readError}
      {actionError !== null && <ErrorNote message={actionError} />}

      <RunSplitNote note={splitNote} run={run} openOn={data.splitHold?.effectiveOn} replacesAt={replaced} today={data.today} />

      <IbHoldBanner
        run={run}
        hold={data.splitHold}
        books={data.books}
        today={data.today}
        dayCancel={shown.dayCancel}
        assumedSplits={data.plan.assumedSplits}
        stale={stale}
        onChanged={splitAnswered}
        onNote={setSplitNote}
        onResume={() => setStatus('active')}
      />
      <IbJumpBanner runId={id} plan={data.plan} hold={data.splitHold} today={data.today} askAgainUntil={data.askAgainUntil} onChanged={splitAnswered} onNote={setSplitNote} />
      <IbExpectedSplitBanner runId={id} today={data.today} expected={expectedSplit} books={data.books} lastClose={data.lastClose} onChanged={splitAnswered} onNote={setSplitNote} />
      <IbSplitBanner runId={id} splits={data.plan.assumedSplits} block={data.plan.splitBlock} today={data.today} lastClose={data.lastClose?.close ?? null} closed={closed} stale={stale} paused={resumeInBanner} resumeAbove={resumeAbove} onChanged={splitAnswered} onNote={setSplitNote} />
      {!closed && <IbSplitMergeBanner runId={id} block={data.plan.splitBlock} onChanged={splitAnswered} />}
      <IbSplitMismatchLine mismatches={data.plan.splitMismatches} />
      <IbPendingBanners pendingCount={data.pendingCount} waitingCount={data.waitingCount} onOpenPending={openPending} />

      {/* An answered ask leaves its fills in Pending: the open tab reads its view again, in place, and the tab's count with the run. */}
      {broker !== null && <BrokerPanel runId={id} broker={broker} onChanged={() => Promise.all([reloadOwn(), reloadBroker()])} />}

      <Card>
        <IbSummary detail={data} onChanged={() => void reloadOwn()} />
      </Card>
      <Card>
        <IbOrdersPanel detail={shown} stale={stale} onChanged={ordersChanged} hideNotCountedYet={tab === 'pending'} />
      </Card>

      <div className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            ref={item.id === 'pending' ? pendingTabRef : undefined}
            data-testid={`ibTab-${item.id}`}
            onClick={() => selectTab(item.id)}
            className={`scroll-mt-28 rounded px-3 py-1.5 text-sm font-medium ${
              tab === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
            }`}
          >
            {item.id === 'pending' && openCount > 0 ? t('ib.tabPendingCount', { n: openCount }) : t(item.labelKey)}
          </button>
        ))}
      </div>

      <Card>
        {tab === 'fills' && <IbFillsPanel key={`f${panelKey}`} {...fillsProps} />}
        {tab === 'pending' && <IbPendingPanel key={`p${panelKey}`} runId={id} detail={data} refreshKey={pendingKey} onChanged={panelProps.onChanged} />}
        {tab === 'corrections' && <IbCorrectionsPanel
            key={`c${panelKey}`}
            {...panelProps}
            onChanged={reread}
            cashAdjustable={data.cashAdjustable}
            closed={closed}
            cycleStart={data.cycle.startDate}
            expectedSplit={expectedSplit}
            onNote={setSplitNote}
          />}
        {tab === 'cycles' && <IbRunCyclesPanel key={`y${panelKey}`} runId={id} status={run.status} onOpenPending={openPending} />}
        {tab === 'alerts' && <NotificationsPanel key={`n${panelKey}`} runId={id} />}
      </Card>

      {confirming !== null && (
        <IbStatusConfirmModal
          confirming={confirming}
          busyStatus={busyStatus}
          ordersSentToday={ordersSentToday}
          pauseVoids={pauseVoids}
          onDismiss={() => setConfirming(null)}
          onConfirm={setStatus}
        />
      )}

      {uploadOpen && (
        <UploadDialog
          target={{ runId: id }}
          onClose={({ uploaded, goToPending }: UploadCloseOutcome) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            if (uploaded) selectTab(goToPending ? 'pending' : tab, reread);
          }}
        />
      )}

      {showSettings && <IbSettingsModal run={run} cycleSplits={data.cycle.splits} onClose={() => setShowSettings(false)} onSaved={() => void reloadOwn()} />}
    </>,
  );
}
