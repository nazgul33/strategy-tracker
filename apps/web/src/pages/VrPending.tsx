// VR Pending page: the waiting screenshot fills of every VR run in one pending review, a head per run, and each run's lists under it.
// One run's view that fails shows in that run's block over its lists; the other runs draw.
import { useRef, useState } from 'react';

import { vrApi } from '../api.vr';
import type { VrRunSummaryDto } from '../api.vr.types';
import { UploadDialog } from '../components/forms/UploadDialog';
import { useMounted } from '../components/hooks';
import type { ViewGroupWire } from '../components/pending/pendingViewTypes';
import { usePendingView } from '../components/pending/usePendingView';
import { VrPendingReview } from '../components/vr/VrPendingPanel';
import { Button, Card, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { errorText } from '../errortext';
import { centsUsd } from '../format';
import { useT } from '../i18n';

interface Shown {
  runs: (VrRunSummaryDto & { groups: ViewGroupWire[]; viewError?: unknown })[];
}

export function VrPendingPage() {
  const t = useT();
  // A run that reported waiting fills stays shown for the whole visit, even after its last fill is decided.
  const seen = useRef(new Set<number>());
  // Bumped after an upload: the runs and their views are read again in place.
  const [refresh, setRefresh] = useState(0);
  const { data, error, loading, reading, reads, read } = usePendingView<Shown>(
    async () => {
      const all = await vrApi.listRuns();
      for (const r of all) if (r.pendingCount > 0) seen.current.add(r.id);
      // Runs by id: the order the view shows them in and the press writes them in.
      const runs = all.filter((r) => seen.current.has(r.id)).sort((a, b) => a.id - b.id);
      const views = await Promise.allSettled(runs.map((r) => vrApi.pendingView(r.id)));
      return {
        runs: runs.map((r, i) => {
          const v = views[i]!;
          return v.status === 'fulfilled' ? { ...r, groups: v.value.groups } : { ...r, groups: [], viewError: v.reason };
        }),
      };
    },
    [],
    refresh,
  );
  const [uploadOpen, setUploadOpen] = useState(false);
  // A press of "Confirm checked" runs: an upload would read the view again under it, so the button waits.
  const [pressing, setPressing] = useState(false);
  const mounted = useMounted();

  const name = (r: VrRunSummaryDto) => (
    <a href={`#/vr/${r.id}`} className="font-medium text-primary hover:underline">
      {r.name}
    </a>
  );
  const head = (r: VrRunSummaryDto) => (
    <>
      {name(r)}
      <span data-testid={`vrPendingHeld-${r.id}`} className="ml-2">
        {t('vr.pendingHeld', { shares: r.shares, pool: centsUsd(r.poolCents) })}
      </span>
      {r.status === 'closed' && <span className="ml-2">{t('pendingRunClosed')}</span>}
    </>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('navPending')}</h1>
        <Button data-testid="uploadScreenshot" variant="secondary" disabled={pressing} onClick={() => setUploadOpen(true)}>
          {t('upload.title')}
        </Button>
      </div>

      {loading ? (
        <Spinner />
      ) : data === undefined || (data.runs.length === 0 && error !== undefined) ? (
        <div className="flex items-center gap-3">
          <ErrorNote message={errorText(error, t, 'vrErr')} />
          <Button onClick={() => void read()}>{t('retry')}</Button>
        </div>
      ) : (
        <Card>
          {data.runs.length === 0 ? (
            <EmptyNote>{t('vr.pendingEmpty')}</EmptyNote>
          ) : (
            <VrPendingReview
              runs={data.runs.map((r) => ({ runId: r.id, ticker: r.ticker, costPpm: r.costPpm, closed: r.status === 'closed', groups: r.groups, ...(r.viewError === undefined ? {} : { viewError: r.viewError }), head: head(r), name: name(r) }))}
              error={error}
              read={read}
              reading={reading}
              reads={reads}
              onChanged={() => {}}
              onBusyChange={setPressing}
            />
          )}
        </Card>
      )}
      {uploadOpen && (
        <UploadDialog
          target={{ strategy: 'vr' }}
          onClose={({ uploaded, goToPending }) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            // "Go to pending" lands on this same page, so it re-reads like a plain close.
            if (uploaded || goToPending) setRefresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
