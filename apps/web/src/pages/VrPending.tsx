// VR Pending page: the waiting screenshot fills of every VR run, one section per run.
import { useRef, useState } from 'react';

import { vrApi } from '../api.vr';
import { UploadDialog } from '../components/forms/UploadDialog';
import { useAsync, useMounted } from '../components/hooks';
import { VrPendingPanel } from '../components/vr/VrPendingPanel';
import { Button, Card, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { useT } from '../i18n';

export function VrPendingPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => vrApi.listRuns(), []);
  const [uploadOpen, setUploadOpen] = useState(false);
  // The popup tells its host once when it is unmounted mid-batch; a host that is going away reads nothing again.
  const mounted = useMounted();
  // Bumped after an upload: every shown section re-reads its rows in place.
  const [refresh, setRefresh] = useState(0);
  // A run that reported waiting fills stays shown for the whole visit, even after its last fill is decided.
  const seen = useRef(new Set<number>());
  for (const r of data ?? []) if (r.pendingCount > 0) seen.current.add(r.id);
  const shown = (data ?? []).filter((r) => seen.current.has(r.id));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('navPending')}</h1>
        <Button data-testid="uploadScreenshot" variant="secondary" onClick={() => setUploadOpen(true)}>
          {t('upload.title')}
        </Button>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <>
          {error && (
            <div className="flex items-center gap-3">
              <ErrorNote message={error} />
              <Button onClick={() => void reload()}>{t('retry')}</Button>
            </div>
          )}
          {!error && shown.length === 0 && (
            <Card>
              <EmptyNote>{t('vr.pendingEmpty')}</EmptyNote>
            </Card>
          )}
          {shown.map((r) => (
            <section key={r.id} data-testid={`vrPendingRun-${r.id}`}>
              <Card>
                <div className="mb-3">
                  <a href={`#/vr/${r.id}`} className="font-medium text-primary hover:underline">
                    {r.name}
                  </a>
                  <div className="font-mono text-[11px] text-muted-foreground">{r.ticker}</div>
                </div>
                <VrPendingPanel runId={r.id} costPpm={r.costPpm} refreshKey={refresh} onChanged={() => void reload()} />
              </Card>
            </section>
          ))}
        </>
      )}
      {uploadOpen && (
        <UploadDialog
          target={{ strategy: 'vr' }}
          onClose={({ uploaded, goToPending }) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            // "Go to pending" lands on this same page, so it re-reads like a plain close.
            if (uploaded || goToPending) {
              void reload();
              setRefresh((n) => n + 1);
            }
          }}
        />
      )}
    </div>
  );
}
