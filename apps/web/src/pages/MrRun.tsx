// Run detail: header + progress stats, price-history chart, bucket board,
// lifecycle actions, the Edit-run modal (extracted to mr/EditRunModal),
// and the tabbed panels (orders / pending / fills / history / notifications).
import { useEffect, useRef, useState } from 'react';

import { api } from '../api';
import type { RunStatus } from '../api';
import { BrokerPanel } from '../components/broker/BrokerPanel';
import { useRunBroker } from '../components/broker/useRunBroker';
import { MrBucketBoard } from '../components/mr/BucketBoard';
import { replaceHash, useAsync, useMounted, useRefreshOnFocus } from '../components/hooks';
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
import { SplitHoldBanner } from '../components/SplitHoldBanner';
import { Button, Card, ErrorNote, SectionTitle, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { mrRunHash, type MrRunTab } from '../routes';

export function MrRunPage({ id, tab: addressTab, highlightNoticeId }: { id: number; tab?: MrRunTab; highlightNoticeId?: number }) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getRun(id), [id]);
  // A pool, gap or fill changed in another tab shows when this one is looked at again.
  useRefreshOnFocus(() => void reload());
  // An account run (its fills come from a broker account) has the Broker card and no screenshot upload.
  const { broker, reload: reloadBroker } = useRunBroker(id);

  const tab = addressTab ?? 'orders';
  const [panelKey, setPanelKey] = useState(0);
  const [tabKey, setTabKey] = useState(0);
  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showClose, setShowClose] = useState(false);
  const [showPool, setShowPool] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  // Bumped when something outside the Pending tab changed what waits (an upload, a typed fill, a split answer): its view reads again in place.
  const [pendingKey, setPendingKey] = useState(0);
  // Bumped when something outside the Fills tab may have changed the fills: its list reads again in place.
  const [fillsKey, setFillsKey] = useState(0);
  const [recalcResult, setRecalcResult] = useState<RecalcResult | null>(null);
  const [latestClose, setLatestClose] = useState<string | null>(null);
  const mounted = useMounted();
  const addFill = useMrAddFill(reload);

  const startPanelsOver = () => {
    setPanelKey((k) => k + 1); // remount self-fetching panels so they re-read
    setTabKey((k) => k + 1);
  };

  // The address picks the tab and the notice. A change starts the panels over during this render, not in an effect, so that a
  // newly shown panel mounts (and reads) once; the run is read again after it.
  const address = `${tab}:${highlightNoticeId ?? ''}`;
  const [drawnAddress, setDrawnAddress] = useState(address);
  if (drawnAddress !== address) {
    setDrawnAddress(address);
    startPanelsOver();
    setUploadOpen(false); // a result link in the dialog leads here
  }
  const readAddress = useRef(address);
  useEffect(() => {
    if (readAddress.current === address) return;
    readAddress.current = address;
    void reload();
  }, [address, reload]);

  const selectTab = (next: MrRunTab) => {
    // A click that leaves tab and notice as they are changes no prop, so it starts over here.
    if (next === tab && highlightNoticeId === undefined) {
      startPanelsOver();
      void reload();
    }
    replaceHash(mrRunHash(id, next));
  };

  const setStatus = async (status: RunStatus) => {
    setBusyStatus(status);
    setActionError(null);
    try {
      await api.setRunStatus(id, status);
      await reload();
    } catch (err) {
      setActionError(errorText(err, t));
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

  if (loading && !data) return <Spinner />;
  if (!data) {
    return error ? (
      <div className="flex items-center gap-3">
        <ErrorNote message={error} />
        <Button onClick={() => void reload()}>{t('retry')}</Button>
      </div>
    ) : (
      <Spinner />
    );
  }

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
      />

      {actionError !== null && <ErrorNote message={actionError} />}

      <SplitHoldBanner key={panelKey} runId={id} closed={runClosed} onChanged={() => { setPanelKey((k) => k + 1); setPendingKey((k) => k + 1); setFillsKey((k) => k + 1); return reload(); }} />

      {broker !== null && (
        // An answered ask leaves its fills in Pending: the open tab reads its view again, in place.
        <BrokerPanel runId={id} broker={broker} onChanged={() => { setPendingKey((k) => k + 1); return Promise.all([reload(), reloadBroker()]); }} />
      )}

      <MrRunStats run={run} />

      <Card>
        <SectionTitle>{t('runDetail.priceHistoryTitle')}</SectionTitle>
        <MrPriceChart runId={run.id} today={run.today} onLatestClose={setLatestClose} />
      </Card>

      <Card>
        <SectionTitle>{t('bucketBoard')}</SectionTitle>
        <MrBucketBoard buckets={run.state.buckets} ages={run.state.ages} />
      </Card>

      <MrRunTabBar tab={tab} onSelect={selectTab} />

      <Card>
        {tab === 'orders' && <MrOrdersPanel runId={id} runClosed={runClosed} />}
        {tab === 'pending' && (
          // Keyed on tabKey (a tab click remounts it) but not on panelKey: it reads itself again after each of its actions.
          <MrPendingReview
            key={`p${tabKey}`}
            runId={id}
            costPpm={run.costPpm}
            refreshKey={pendingKey}
            onChanged={() => {
              setPanelKey((k) => k + 1); // re-read the panelKey-keyed panels and the run
              setFillsKey((k) => k + 1); // a press can end after the switch to Fills
              void reload();
            }}
          />
        )}
        {tab === 'fills' && (
          // Keyed on tabKey (a tab click remounts it) but not on panelKey: a write re-reads it in place, keeping what is open.
          <MrFillsPanel
            key={`f${tabKey}`}
            refreshKey={fillsKey}
            runId={id}
            costPpm={run.costPpm}
            closedIndexes={run.state.closed.map((c) => c.index)}
            buckets={run.state.buckets}
            runClosed={runClosed}
            onMutated={() => {
              setPanelKey((k) => k + 1);
              void reload();
            }}
          />
        )}
        {tab === 'history' && <MrRunHistory closed={run.state.closed} onRecalc={runClosed ? undefined : recalc} />}
        {tab === 'notifications' && <NotificationsPanel key={`n${panelKey}`} runId={id} highlightId={highlightNoticeId} />}
      </Card>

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
            setPanelKey((k) => k + 1);
            setPendingKey((k) => k + 1);
            setFillsKey((k) => k + 1);
            void reload();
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
            if (goToPending && tab !== 'pending') selectTab('pending');
            else {
              setPanelKey((k) => k + 1);
              setPendingKey((k) => k + 1);
              setFillsKey((k) => k + 1);
              void reload();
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
