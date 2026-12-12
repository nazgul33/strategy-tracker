// IB Pending page: the IB runs that have days running on assumed fills or screenshot fills waiting to be confirmed, whatever
// their status (a run closed on a day whose orders went out keeps that day assumed), each linked to its run page's Pending tab,
// where the days are settled and the fills confirmed. An upload for the IB strategy is made here.
import { useState } from 'react';

import { ibApi } from '../api.ib';
import { UploadDialog } from '../components/forms/UploadDialog';
import { useAsync, useMounted } from '../components/hooks';
import { countText } from '../components/ib/ibAssumedText';
import { Button, Card, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { useT } from '../i18n';

export function IbPendingPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listRuns(), []);
  const [uploadOpen, setUploadOpen] = useState(false);
  // The popup tells its host once when it is unmounted mid-batch; a host that is going away reads nothing again.
  const mounted = useMounted();
  const shown = (data ?? []).filter((r) => r.pendingCount > 0 || r.waitingCount > 0);

  return (
    <div data-testid="ib-pending-page" className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('navPending')}</h1>
        <Button data-testid="uploadScreenshot" variant="secondary" onClick={() => setUploadOpen(true)}>
          {t('upload.title')}
        </Button>
      </div>

      {loading ? (
        <Spinner />
      ) : error ? (
        <div className="flex items-center gap-3">
          <ErrorNote message={error} />
          <Button onClick={() => void reload()}>{t('retry')}</Button>
        </div>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyNote>{t('ib.pendingPage.empty')}</EmptyNote>
        </Card>
      ) : (
        shown.map((r) => (
          <section key={r.id} data-testid={`ibPendingRun-${r.id}`}>
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <a href={`#/ib/${r.id}?tab=pending`} className="font-medium text-primary hover:underline">
                    {r.name}
                  </a>
                  <div className="font-mono text-[11px] text-muted-foreground">{r.ticker}</div>
                </div>
                <div className="text-sm tabular-nums">
                  {r.pendingCount > 0 && <p>{countText(t, 'ib.pendingRunLine', r.pendingCount)}</p>}
                  {r.waitingCount > 0 && <p>{countText(t, 'ib.waitingRunLine', r.waitingCount)}</p>}
                </div>
              </div>
            </Card>
          </section>
        ))
      )}
      {uploadOpen && (
        <UploadDialog
          target={{ strategy: 'ib' }}
          onClose={({ uploaded, goToPending }) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            // "Go to pending" lands on this same page, so it re-reads like a plain close.
            if (uploaded || goToPending) void reload();
          }}
        />
      )}
    </div>
  );
}
