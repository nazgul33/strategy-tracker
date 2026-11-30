// IB Pending page: the IB runs that have days running on assumed fills, whatever their status (a run closed on a day whose
// orders went out keeps that day assumed), each linked to its run page's Pending tab, where the days are settled.
import { ibApi } from '../api.ib';
import { useAsync } from '../components/hooks';
import { countText } from '../components/ib/ibAssumedText';
import { Button, Card, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { useT } from '../i18n';

export function IbPendingPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => ibApi.listRuns(), []);
  const shown = (data ?? []).filter((r) => r.pendingCount > 0);

  return (
    <div data-testid="ib-pending-page" className="space-y-4">
      <h1 className="text-xl font-semibold">{t('navPending')}</h1>

      {loading ? (
        <Spinner />
      ) : error ? (
        <div className="flex items-center gap-3">
          <ErrorNote message={error} />
          <Button onClick={() => void reload()}>{t('retry')}</Button>
        </div>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyNote>{t('ib.assumed.empty')}</EmptyNote>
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
                <p className="text-sm tabular-nums">{countText(t, 'ib.pendingRunLine', r.pendingCount)}</p>
              </div>
            </Card>
          </section>
        ))
      )}
    </div>
  );
}
