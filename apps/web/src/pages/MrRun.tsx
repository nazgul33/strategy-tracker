// Run detail: header + progress stats, price-history chart, bucket board,
// lifecycle actions, the Edit-run modal (extracted to mr/EditRunModal),
// and the tabbed panels (orders / pending / fills / history / notifications).
import { useState } from 'react';

import { api, ApiError } from '../api';
import type { RunStatus } from '../api';
import { BrokerPanel } from '../components/broker/BrokerPanel';
import { useRunBroker } from '../components/broker/useRunBroker';
import { MrBucketBoard } from '../components/mr/BucketBoard';
import { useAsync, useMounted, useRefreshOnFocus, useRereadRun } from '../components/hooks';
import { MrPriceChart } from '../components/mr/PriceChart';
import { MrRecalcResultModal, type RecalcResult } from '../components/mr/RecalcSummary';
import { MrEditRunModal } from '../components/mr/EditRunModal';
import { MrCloseRunModal } from '../components/mr/CloseRunModal';
import { MrPendingReview } from '../components/mr/PendingReview';
import { MrRunAddFillDialog, useMrAddFill } from '../components/mr/RunAddFill';
import { UploadDialog, type UploadCloseOutcome } from '../components/forms/UploadDialog';
import { MrRunHeader } from '../components/mr/RunHeader';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { MrOrdersPanel } from '../components/mr/OrdersPanel';
import { MrFillsPanel } from '../components/mr/RunPanels';
import { MrRunHistory } from '../components/mr/RunHistory';
import { MrRunStats } from '../components/mr/RunStats';
import { MrRunTabBar } from '../components/mr/RunTabs';
import { useMrRunTabs } from '../components/mr/useRunTabs';
import { MrFoldCard } from '../components/mr/FoldCard';
import { SplitHoldBanner } from '../components/SplitHoldBanner';
import { bannerOwnsResume } from '../components/SplitPauseParts';
import { RunSplitNote, type SplitNote } from '../components/TodayAnswerNote';
import { Button, Card, ErrorNote, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import type { MrRunTab } from '../routes';

export function MrRunPage({ id, tab: addressTab, highlightNoticeId }: { id: number; tab?: MrRunTab; highlightNoticeId?: number }) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getRun(id), [id]);
  // A pool, gap or fill changed in another tab shows when this one is looked at again.
  useRefreshOnFocus(() => void reload());
  const { bannerKey, rereading, reread } = useRereadRun(reload);
  // An account run (its fills come from a broker account) has the Broker card and no screenshot upload.
  const { broker, reload: reloadBroker } = useRunBroker(id);

  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // What became of the last split answer or Resume: held here, because the banner that asks is remounted by an answer.
  const [splitNote, setSplitNote] = useState<SplitNote | null>(null);
  const [splitUnread, setSplitUnread] = useState(false);
  const [showClose, setShowClose] = useState(false);
  const [showPool, setShowPool] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  // Bumped when something outside the Pending tab changed what waits (an upload, a typed fill, a split answer): its view reads again in place.
  const [pendingKey, setPendingKey] = useState(0);
  // Bumped when something outside the Orders and Fills tabs may have changed the fills or the orders: the shown list reads again in place.
  const [fillsKey, setFillsKey] = useState(0);
  const [recalcResult, setRecalcResult] = useState<RecalcResult | null>(null);
  const [latestClose, setLatestClose] = useState<string | null>(null);
  const mounted = useMounted();
  const addFill = useMrAddFill(reload);

  const { tab, panelKey, tabKey, rereadPanels, selectTab, goToTab, barRef, markRef } = useMrRunTabs({
    id,
    addressTab,
    highlightNoticeId,
    shown: data !== undefined,
    reload, // a tab press reads the run alone: the split banner keeps what it shows
    onAddressChange: () => setUploadOpen(false), // a result link in the dialog leads here
  });

  const setStatus = async (status: RunStatus) => {
    setBusyStatus(status);
    setActionError(null);
    setSplitNote(null);
    try {
      const today = await api.setRunStatus(id, status);
      if (today) setSplitNote({ today });
      if (status === 'closed') setFillsKey((k) => k + 1); // the close cancels the open orders
      await reread();
    } catch (err) {
      setActionError(errorText(err, t, undefined, data?.ticker));
      // A 409 says the run is not what the page shows (a split to answer, a status changed elsewhere): read it again.
      if (err instanceof ApiError && err.status === 409) {
        rereadPanels();
        await reread();
      }
    } finally {
      setBusyStatus(null);
    }
  };

  const recalc = async () => {
    setActionError(null);
    try {
      const res = await api.recalcRun(id);
      // fillCount is only reported by the recalc endpoint (never absent here).
      setRecalcResult({ deltaCents: res.deltaCents, fillCount: res.fillCount! });
      await reload();
    } catch (err) {
      setActionError(errorText(err, t, 'recalcErr'));
    }
  };

  // also shown over the run when a read of it failed: what is on screen may then be older than what was just done
  const readError = error !== undefined && (
    <div data-testid="runReadError" className="flex items-center gap-3">
      <ErrorNote message={error} />
      <Button onClick={() => void reload()}>{t('retry')}</Button>
    </div>
  );
  if (loading && !data) return <Spinner />;
  if (!data) return readError || <Spinner />;

  const run = data;
  // A closed run is a record: the controls the server would refuse (Add fill, Update, the pool top-up, an order cancel) are not offered.
  const runClosed = run.status === 'closed';

  return (
    <div className="space-y-4">
      <MrRunHeader
        run={run}
        busyStatus={busyStatus}
        onEditPool={() => setShowPool(true)}
        onAskClose={() => setShowClose(true)}
        onSetStatus={(status) => void setStatus(status)}
        addingFill={addFill.opening}
        onAddFill={() => void addFill.openFill()}
        onUpload={broker === null ? () => setUploadOpen(true) : undefined}
        runClosed={runClosed}
        resumeInBanner={!splitUnread && bannerOwnsResume(run, run.splitHold)}
      />

      {readError}
      {actionError !== null && <ErrorNote message={actionError} />}

      <RunSplitNote note={splitNote} run={run} />

      <SplitHoldBanner
        key={bannerKey}
        runId={id}
        run={run}
        splitHold={run.splitHold}
        onReadFailed={setSplitUnread}
        stale={error !== undefined}
        rereading={rereading}
        onMoved={reload}
        closed={runClosed}
        onNote={setSplitNote}
        onResume={() => setStatus('active')}
        onChanged={() => { rereadPanels(); setPendingKey((k) => k + 1); setFillsKey((k) => k + 1); return reread(); }}
      />

      {broker !== null && (
        // An answered ask leaves its fills in Pending: the open tab reads its view again, in place.
        <BrokerPanel runId={id} broker={broker} onChanged={() => { setPendingKey((k) => k + 1); return Promise.all([reload(), reloadBroker()]); }} />
      )}

      <MrRunStats run={run} />

      <MrFoldCard id="chart" title={t('runDetail.priceHistoryTitle')}>
        <MrPriceChart runId={run.id} today={run.today} onLatestClose={setLatestClose} />
      </MrFoldCard>

      <MrFoldCard id="buckets" title={t('bucketBoard')}>
        <MrBucketBoard buckets={run.state.buckets} ages={run.state.ages} />
      </MrFoldCard>

      <div ref={markRef} aria-hidden="true" style={{ scrollMarginTop: 'var(--topbar-h, 0px)' }} />
      {/* z-30: under the top bar and a row's menu (40). */}
      <div ref={barRef} data-testid="mrTabBar" className="sticky top-[var(--topbar-h,0px)] z-30 bg-background py-2">
        <MrRunTabBar tab={tab} onSelect={selectTab} />
      </div>

      {/* With a tab in the address, room to bring the bar to the top while the panel is short or still loading. 8rem: a little less
          than what else is below the bar's top (the bar and its gap, then `main`'s padding and the footer of Layout.tsx).
          The scroll margin keeps a control focused from the keyboard from stopping behind the top bar and the tab bar. */}
      <div
        data-testid="mrTabPanel"
        className={`[&_:is(a,button,input,select)]:scroll-mt-[calc(var(--topbar-h,0px)+6rem)] ${addressTab === undefined ? '' : 'min-h-[calc(100vh-var(--topbar-h,0px)-8rem)]'}`}
      >
        <Card>
          {tab === 'orders' && <MrOrdersPanel runId={id} runClosed={runClosed} refreshKey={fillsKey} />}
          {tab === 'pending' && (
            // Keyed on tabKey (a tab click, or a tab or notice change from the address, remounts it) but not on panelKey: it reads itself again after each of its actions.
            <MrPendingReview
              key={`p${tabKey}`}
              runId={id}
              costPpm={run.costPpm}
              refreshKey={pendingKey}
              onChanged={() => {
                rereadPanels(); // re-read the panelKey-keyed panels
                setFillsKey((k) => k + 1); // a press can end after the switch to Fills
                void reread();
              }}
            />
          )}
          {tab === 'fills' && (
            // Keyed on tabKey (a tab click, or a tab or notice change from the address, remounts it) but not on panelKey: a write re-reads it in place, keeping what is open.
            <MrFillsPanel
              key={`f${tabKey}`}
              refreshKey={fillsKey}
              runId={id}
              costPpm={run.costPpm}
              closedIndexes={run.state.closed.map((c) => c.index)}
              buckets={run.state.buckets}
              runClosed={runClosed}
              onMutated={() => { rereadPanels(); void reread(); }}
            />
          )}
          {tab === 'history' && <MrRunHistory closed={run.state.closed} onRecalc={runClosed ? undefined : recalc} />}
          {tab === 'notifications' && <NotificationsPanel key={`n${panelKey}`} runId={id} highlightId={highlightNoticeId} />}
        </Card>
      </div>

      {showClose && (
        <MrCloseRunModal
          busy={busyStatus === 'closed'}
          onCancel={() => setShowClose(false)}
          onConfirm={() => {
            setShowClose(false);
            void setStatus('closed');
          }}
        />
      )}

      {showPool && (
        <MrEditRunModal
          runId={id}
          poolCents={run.poolCents}
          initialBuyPpm={run.buyGapPpm}
          initialSellPpm={run.sellGapPpm}
          initialCutLossPpm={run.cutLossPpm}
          buckets={run.state.buckets}
          latestClose={latestClose}
          runClosed={runClosed}
          onClose={() => setShowPool(false)}
          onSaved={() => void reload()}
          onStale={() => void reload()}
        />
      )}
      {addFill.open && (
        <MrRunAddFillDialog
          run={run}
          onClose={addFill.close}
          onStale={() => void reload()}
          onSaved={() => {
            addFill.close();
            rereadPanels();
            setPendingKey((k) => k + 1);
            setFillsKey((k) => k + 1);
            void reread();
          }}
        />
      )}
      {uploadOpen && (
        <UploadDialog
          target={{ runId: run.id }}
          onClose={({ uploaded, goToPending }: UploadCloseOutcome) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            if (!uploaded) return;
            // Already on Pending: re-read in place, since a tab switch remounts the view and drops its ticks and picks.
            const inPlace = !goToPending || tab === 'pending';
            if (goToPending) goToTab('pending');
            if (inPlace) {
              rereadPanels();
              setPendingKey((k) => k + 1);
              setFillsKey((k) => k + 1);
              void reread();
            }
          }}
        />
      )}
      {recalcResult !== null && (
        <div data-testid="recalcResult">
          <MrRecalcResultModal
            result={recalcResult}
            // Dismissing (OK, ✕ or backdrop) reloads the run: a zero-delta edit
            // can still re-open a closed bucket or change cash shown elsewhere.
            onClose={() => {
              setRecalcResult(null);
              void reload();
            }}
          />
        </div>
      )}
    </div>
  );
}
