// Run detail: header + progress stats, price-history chart, bucket board,
// lifecycle actions, the Edit-run modal (extracted to forms/EditRunModal),
// and the tabbed panels (orders / pending / fills / history / notifications).
import { useState } from 'react';

import { api } from '../api';
import type { RunStatus } from '../api';
import { BucketBoard } from '../components/BucketBoard';
import { useAsync, useMounted, useRefreshOnFocus } from '../components/hooks';
import { PriceChart } from '../components/PriceChart';
import { RecalcResultModal, type RecalcResult } from '../components/RecalcSummary';
import { EditRunModal } from '../components/forms/EditRunModal';
import { CloseRunModal } from '../components/forms/CloseRunModal';
import { CorrectionList } from '../components/forms/CorrectionList';
import { useKeepNotices } from '../components/forms/KeepNotices';
import { PendingTable } from '../components/forms/PendingTable';
import { RunAddFillDialog, useAddFill } from '../components/forms/RunAddFill';
import { UploadDialog, type UploadCloseOutcome } from '../components/forms/UploadDialog';
import { RunHeader } from '../components/RunHeader';
import { FillsPanel, NotificationsPanel, OrdersPanel } from '../components/RunPanels';
import { RunHistory } from '../components/RunHistory';
import { RunStats } from '../components/RunStats';
import { RunTabBar, type RunTab } from '../components/RunTabs';
import { SplitHoldBanner } from '../components/SplitHoldBanner';
import { Button, Card, ErrorNote, SectionTitle, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';

export function RunDetailPage({
  id,
  initialTab,
  highlightNoticeId: deepLinkNoticeId,
}: {
  id: number;
  initialTab?: 'notifications' | 'pending';
  highlightNoticeId?: number;
}) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getRun(id), [id]);
  // Owned here, not inside the table: switching tabs remounts the pending
  // panel, and a warning the operator has not dismissed must survive that.
  const keepNotices = useKeepNotices();
  // A pool, gap or fill changed in another tab shows when this one is looked at again.
  useRefreshOnFocus(() => void reload());

  const [tab, setTab] = useState<RunTab>(initialTab ?? 'orders');
  // Only the deep-linked visit highlights; the first tab switch drops it for good.
  const [highlightNoticeId, setHighlightNoticeId] = useState(deepLinkNoticeId);
  const [panelKey, setPanelKey] = useState(0);
  const [tabKey, setTabKey] = useState(0);
  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showClose, setShowClose] = useState(false);
  const [showPool, setShowPool] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadKey, setUploadKey] = useState(0);
  const [recalcResult, setRecalcResult] = useState<RecalcResult | null>(null);
  const [latestClose, setLatestClose] = useState<string | null>(null);
  const mounted = useMounted();
  const addFill = useAddFill(reload);

  const selectTab = (next: RunTab) => {
    setTab(next);
    setHighlightNoticeId(undefined);
    setPanelKey((k) => k + 1); // remount self-fetching panels so they re-read
    setTabKey((k) => k + 1);
    void reload();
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
      <RunHeader
        run={run}
        busyStatus={busyStatus}
        onEditPool={() => setShowPool(true)}
        onAskClose={() => setShowClose(true)}
        onSetStatus={(status) => void setStatus(status)}
        addingFill={addFill.opening}
        onAddFill={() => void addFill.openFill()}
        onUpload={() => setUploadOpen(true)}
        runClosed={runClosed}
      />

      {actionError !== null && <ErrorNote message={actionError} />}

      <SplitHoldBanner key={panelKey} runId={id} closed={runClosed} onChanged={() => { setPanelKey((k) => k + 1); return reload(); }} />

      <RunStats run={run} />

      <Card>
        <SectionTitle>{t('runDetail.priceHistoryTitle')}</SectionTitle>
        <PriceChart runId={run.id} today={run.today} onLatestClose={setLatestClose} />
      </Card>

      <Card>
        <SectionTitle>{t('bucketBoard')}</SectionTitle>
        <BucketBoard buckets={run.state.buckets} ages={run.state.ages} />
      </Card>

      <RunTabBar tab={tab} onSelect={selectTab} />

      <Card>
        {tab === 'orders' && <OrdersPanel runId={id} runClosed={runClosed} />}
        {tab === 'pending' && (
          <div className="space-y-6">
            {/* Both are keyed on tabKey (a tab click remounts them) but not on panelKey: each reloads itself
                after an action, and the pending table re-reads in place when refreshKey changes. */}
            <CorrectionList
              key={`c${tabKey}-${uploadKey}`}
              runId={id}
              onChanged={() => {
                setPanelKey((k) => k + 1); // re-read the panelKey-keyed panels and the run
                void reload();
              }}
            />
            <PendingTable
              key={`p${tabKey}`}
              runId={id}
              notices={keepNotices}
              refreshKey={`${panelKey}:${run.costPpm}`}
            />
          </div>
        )}
        {tab === 'fills' && (
          <FillsPanel
            key={`f${panelKey}`}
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
        {tab === 'history' && <RunHistory closed={run.state.closed} onRecalc={runClosed ? undefined : recalc} />}
        {tab === 'notifications' && <NotificationsPanel key={`n${panelKey}`} runId={id} highlightId={highlightNoticeId} />}
      </Card>

      {showClose && (
        <CloseRunModal
          busy={busyStatus === 'closed'}
          onCancel={() => setShowClose(false)}
          onConfirm={() => {
            setShowClose(false);
            void setStatus('closed');
          }}
        />
      )}

      {showPool && (
        <EditRunModal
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
        <RunAddFillDialog
          run={run}
          onClose={addFill.close}
          onStale={() => void reload()}
          onSaved={() => {
            addFill.close();
            setPanelKey((k) => k + 1);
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
            setUploadKey((k) => k + 1);
            // Already on Pending: re-read in place, since a tab switch remounts the table and drops typed edits.
            if (goToPending && tab !== 'pending') selectTab('pending');
            else {
              setPanelKey((k) => k + 1);
              void reload();
            }
          }}
        />
      )}
      {recalcResult !== null && (
        <div data-testid="recalcResult">
          <RecalcResultModal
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
