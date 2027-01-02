// VR run page: header with the status actions, summary, ladders and the Fills / Pending / Cash / Cycles / Alerts tabs.
import { useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../api';
import type { RunStatus } from '../api';
import { vrApi } from '../api.vr';
import { BrokerPanel } from '../components/broker/BrokerPanel';
import { useRunBroker } from '../components/broker/useRunBroker';
import { useAsync, useMounted, useRefreshOnFocus, useRereadRun } from '../components/hooks';
import { UploadDialog } from '../components/forms/UploadDialog';
import type { UploadCloseOutcome } from '../components/forms/UploadDialog';
import { NotificationsPanel } from '../components/NotificationsPanel';
import { SplitHoldBanner } from '../components/SplitHoldBanner';
import { bannerOwnsResume } from '../components/SplitPauseParts';
import { RunSplitNote, type SplitNote } from '../components/TodayAnswerNote';
import { Badge, Button, Card, ErrorNote, Modal, Spinner } from '../components/ui';
import { VrCashPanel } from '../components/vr/VrCashPanel';
import { VrCycleDriftNote } from '../components/vr/VrCycleDriftNote';
import { VrCyclesPanel } from '../components/vr/VrCyclesPanel';
import { VrFillsPanel } from '../components/vr/VrFillsPanel';
import { onSplit, VrLadders } from '../components/vr/VrLadders';
import { VrPendingPanel } from '../components/vr/VrPendingPanel';
import { VrSettingsModal } from '../components/vr/VrSettingsModal';
import { VrSummary } from '../components/vr/VrSummary';
import { errorText } from '../errortext';
import { useStamp } from '../displayZone';
import { costPercentText } from '../format';
import { useT } from '../i18n';
import { enumLabelKey, runActions, runStatusTone } from '../viewmodels';

type Tab = 'fills' | 'pending' | 'cash' | 'cycles' | 'alerts';

const TABS: { id: Tab; labelKey: string }[] = [
  { id: 'fills', labelKey: 'tabFills' },
  { id: 'pending', labelKey: 'tabPending' },
  { id: 'cash', labelKey: 'vr.tabCash' },
  { id: 'cycles', labelKey: 'vr.tabCycles' },
  { id: 'alerts', labelKey: 'tabNotifications' },
];

export function VrRunPage({ id, initialTab }: { id: number; initialTab?: 'pending' }) {
  const t = useT();
  const stamp = useStamp();
  const { data, error, loading, reload } = useAsync(() => vrApi.getRun(id), [id]);
  useRefreshOnFocus(() => void reload());
  const { bannerKey, rereading, reread } = useRereadRun(reload);
  // An account run (its fills come from a broker account) has the Broker card and no screenshot upload.
  const { broker, reload: reloadBroker } = useRunBroker(id);
  const [tab, setTab] = useState<Tab>(initialTab ?? 'fills');
  const [panelKey, setPanelKey] = useState(0);
  const [busyStatus, setBusyStatus] = useState<RunStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // What became of the last split answer or Resume: held here, because the banner that asks is remounted by an answer.
  const [splitNote, setSplitNote] = useState<SplitNote | null>(null);
  const [splitUnread, setSplitUnread] = useState(false);
  const [splitListed, setSplitListed] = useState(false);
  const [showClose, setShowClose] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const mounted = useMounted();

  // A tab press reads the run alone: the split banner keeps what it shows. After a write pass `reread`.
  const selectTab = (next: Tab, read = reload) => {
    setTab(next);
    setPanelKey((k) => k + 1); // remount self-fetching panels so they re-read
    void read();
  };

  const setStatus = async (status: RunStatus) => {
    setBusyStatus(status);
    setActionError(null);
    setSplitNote(null);
    try {
      const today = await vrApi.setStatus(id, status);
      if (today) setSplitNote({ today });
      await reread();
    } catch (err) {
      setActionError(errorText(err, t, 'vrErr', data?.run.ticker));
      // A 409 says the run is not what the page shows (a split to answer, a status changed elsewhere): read it again.
      if (err instanceof ApiError && err.status === 409) {
        setPanelKey((k) => k + 1);
        await reread();
      }
    } finally {
      setBusyStatus(null);
    }
  };

  const root = (content: ReactNode) => (
    <div data-testid="vr-run-page" data-run-id={id} className="space-y-4">
      {content}
    </div>
  );

  // also shown over the run when a read of it failed: what is on screen may then be older than what was just done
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
  const resumeInBanner = !splitUnread && bannerOwnsResume(run, data.splitHold);
  const panelProps = { runId: id, costPpm: run.costPpm, today: data.today, onChanged: () => void reread() };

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
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {runActions(run.status).filter((action) => !(action === 'resume' && resumeInBanner)).map((action) =>
            action === 'close' ? (
              <Button key={action} variant="danger" disabled={busyStatus !== null} onClick={() => setShowClose(true)}>
                {t('actionClose')}
              </Button>
            ) : (
              <Button
                key={action}
                variant={action === 'pause' ? 'secondary' : 'primary'}
                busy={busyStatus === (action === 'pause' ? 'paused' : 'active')}
                disabled={busyStatus !== null}
                onClick={() => void setStatus(action === 'pause' ? 'paused' : 'active')}
              >
                {t(action === 'pause' ? 'actionPause' : 'actionResume')}
              </Button>
            ),
          )}
          {!closed && (
            <>
              {broker === null && (
                <Button data-testid="uploadScreenshot" variant="secondary" onClick={() => setUploadOpen(true)}>
                  {t('upload.title')}
                </Button>
              )}
              <Button onClick={() => setShowSettings(true)}>{t('vr.settings')}</Button>
            </>
          )}
        </div>
      </div>

      {readError}
      {actionError !== null && <ErrorNote message={actionError} />}

      <RunSplitNote note={splitNote} run={run} />

      <SplitHoldBanner
        key={bannerKey}
        runId={id}
        run={run}
        splitHold={data.splitHold}
        onReadFailed={setSplitUnread}
        onListed={setSplitListed}
        stale={error !== undefined}
        rereading={rereading}
        onMoved={reload}
        closed={closed}
        onNote={setSplitNote}
        onResume={() => setStatus('active')}
        onChanged={() => { setPanelKey((k) => k + 1); return reread(); }}
      />

      {!closed && data.cycleDrift !== null && <VrCycleDriftNote drift={data.cycleDrift} />}

      {broker !== null && (
        // An answered ask leaves its fills in Pending: the open tab and the tab's count are read again.
        <BrokerPanel runId={id} broker={broker} onChanged={() => { setPanelKey((k) => k + 1); return Promise.all([reread(), reloadBroker()]); }} />
      )}

      <Card>
        <VrSummary detail={data} />
      </Card>
      {/* while the run is read again, or after that failed, the split of the page's older run may be answered: the card would say it is not */}
      {!((rereading || error !== undefined) && onSplit(data)) && (
        <Card>
          <VrLadders detail={data} listed={splitListed} />
        </Card>
      )}

      <div className="flex flex-wrap gap-1">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`vrTab-${item.id}`}
            onClick={() => selectTab(item.id)}
            className={`rounded px-3 py-1.5 text-sm font-medium ${
              tab === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
            }`}
          >
            {item.id === 'pending' && data.pendingCount > 0
              ? t('vr.tabPendingCount', { n: data.pendingCount })
              : t(item.labelKey)}
          </button>
        ))}
      </div>

      <Card>
        {tab === 'fills' && <VrFillsPanel key={`f${panelKey}`} {...panelProps} closed={closed} />}
        {tab === 'pending' && <VrPendingPanel key={`p${panelKey}`} {...panelProps} closed={closed} ticker={run.ticker} />}
        {tab === 'cash' && <VrCashPanel key={`c${panelKey}`} {...panelProps} closed={closed} />}
        {tab === 'cycles' && <VrCyclesPanel key={`y${panelKey}`} runId={id} />}
        {tab === 'alerts' && <NotificationsPanel key={`n${panelKey}`} runId={id} />}
      </Card>

      {showClose && (
        <Modal title={t('actionClose')} onClose={() => setShowClose(false)} dismissible={busyStatus !== 'closed'}>
          <p className="mb-4 text-sm">{t('confirmClose')}</p>
          <div className="flex justify-end gap-2">
            <Button disabled={busyStatus === 'closed'} onClick={() => setShowClose(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="danger"
              busy={busyStatus === 'closed'}
              onClick={() => {
                void setStatus('closed').then(() => setShowClose(false));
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
            if (!mounted.current) return;
            setUploadOpen(false);
            if (uploaded) selectTab(goToPending ? 'pending' : tab, reread);
          }}
        />
      )}

      {showSettings && (
        <VrSettingsModal run={run} onClose={() => setShowSettings(false)} onSaved={() => void reload()} />
      )}
    </>,
  );
}
