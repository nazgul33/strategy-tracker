// Dashboard: every active and paused run of the three strategies, valued at the server's last stored close.
// The page only formats what the server sends; it adds nothing up.
import { useState } from 'react';

import { ApiError } from '../api';
import { dashboardApi, type DashboardGroupDto, type DashboardRowDto, type DashboardStrategy } from '../api.dashboard';
import { useAsync } from '../components/hooks';
import { blockedText } from '../components/ib/ibText';
import { readPriceUsd } from '../components/pending/pendingText';
import { RunStatusCell } from '../components/RunStatusCell';
import { Button, Card, EmptyNote, ErrorNote, Spinner, TableWrap, Td, Th } from '../components/ui';
import { centsUsd, isoDate } from '../format';
import { useT } from '../i18n';
import { mrRunHash } from '../routes';

function CloseCell({ row }: { row: DashboardRowDto }) {
  const t = useT();
  if (row.closeMark === 'missing') {
    return (
      <span data-testid="dashCloseMissing" className="text-warning">
        {t('dash.closeMissing')}
      </span>
    );
  }
  if (row.close === null) return null;
  if (row.closeMark === 'older') {
    return (
      <>
        {readPriceUsd(row.close)}
        <div data-testid="dashCloseOlder" className="text-[11px] text-warning">
          {t('dash.closeOlder', { date: isoDate(row.closeDate) })}
        </div>
      </>
    );
  }
  return <>{readPriceUsd(row.close)}</>;
}

interface StrategyView {
  title: string;
  cashCol: string;
  runHref: (id: number) => string;
  waitingHref: ((id: number) => string) | null;
}

const STRATEGY_VIEW: Record<DashboardStrategy, StrategyView> = {
  'mean-reversion': { title: 'dash.strategyMr', cashCol: 'dash.colCash', runHref: (id) => mrRunHash(id), waitingHref: () => '#/mr/pending' },
  'value-rebalancing': {
    title: 'dash.strategyVr',
    cashCol: 'dash.colPool',
    runHref: (id) => `#/vr/${id}`,
    waitingHref: (id) => `#/vr/${id}?tab=pending`,
  },
  'infinite-buying': { title: 'dash.strategyIb', cashCol: 'dash.colCash', runHref: (id) => `#/ib/${id}`, waitingHref: (id) => `#/ib/${id}?tab=pending` },
};

function FigureCells({ row: r, view, strategy }: { row: DashboardRowDto; view: StrategyView; strategy: DashboardStrategy }) {
  return (
    <>
      <Td className="text-right tabular-nums">{r.shares}</Td>
      <Td className="text-right tabular-nums">
        <CloseCell row={r} />
      </Td>
      <Td className="text-right tabular-nums">
        {r.stockCents === null ? '' : centsUsd(r.stockCents)}
      </Td>
      <Td className={`text-right tabular-nums ${strategy === 'value-rebalancing' && r.cashCents < 0 ? 'text-warning' : ''}`}>{centsUsd(r.cashCents)}</Td>
      <Td className="text-right tabular-nums">{centsUsd(r.valueCents)}</Td>
      <Td className="text-right tabular-nums">
        {r.waiting > 0 && view.waitingHref && (
          <a
            href={view.waitingHref(r.id)}
            data-testid={`dashWaiting-${strategy}-${r.id}`}
            className="font-medium text-warning hover:underline"
          >
            {r.waiting}
          </a>
        )}
      </Td>
    </>
  );
}

function GroupCard({ group: g }: { group: DashboardGroupDto }) {
  const t = useT();
  const view = STRATEGY_VIEW[g.strategy];
  return (
    <section data-testid={`dashGroup-${g.strategy}`}>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">{t(view.title)}</h2>
          <div className="text-sm text-muted-foreground">
            {t('dash.total')}{' '}
            <span data-testid={`dashTotal-${g.strategy}`} className="font-semibold tabular-nums text-foreground">
              {centsUsd(g.totalCents)}
            </span>
          </div>
        </div>
        {g.incomplete && g.runs.some((r) => r.closeMark === 'missing') && (
          <p data-testid={`dashIncomplete-${g.strategy}`} className="text-xs text-warning">
            {t('dash.totalIncomplete')}
          </p>
        )}
        {g.runs.some((r) => r.splitHold && r.stockCents === null) && (
          <p data-testid={`dashSplitHold-${g.strategy}`} className="text-xs text-warning">
            {t('dash.totalSplitHold')}
          </p>
        )}
        {g.runs.some((r) => r.error !== undefined) && (
          <p data-testid={`dashUnreadable-${g.strategy}`} className="text-xs text-warning">
            {t('dash.totalUnreadable')}
          </p>
        )}
        {g.olderClose && (
          <p data-testid={`dashOlderClose-${g.strategy}`} className="text-xs text-warning">
            {t('dash.totalOlderClose')}
          </p>
        )}
        {g.runs.length === 0 ? (
          <EmptyNote>{t('dash.empty')}</EmptyNote>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('dash.colRun')}</Th>
                <Th>{t('dash.colTicker')}</Th>
                <Th>{t('dash.colStatus')}</Th>
                <Th className="text-right">{t('dash.colShares')}</Th>
                <Th className="text-right">{t('dash.colClose')}</Th>
                <Th className="text-right">{t('dash.colStockValue')}</Th>
                <Th className="text-right">{t(view.cashCol)}</Th>
                <Th className="text-right">{t('dash.colValue')}</Th>
                <Th className="text-right">{t('dash.colWaiting')}</Th>
              </tr>
            </thead>
            <tbody>
              {g.runs.map((r) => (
                <tr key={r.id} data-testid={`dashRow-${g.strategy}-${r.id}`} className="hover:bg-muted/50">
                  <Td>
                    <a href={view.runHref(r.id)} className="font-medium text-primary hover:underline">
                      {r.name}
                    </a>
                  </Td>
                  <Td>
                    <span className="font-mono">{r.ticker}</span>
                  </Td>
                  <Td>
                    <RunStatusCell
                      id={r.id}
                      status={r.status}
                      splitHold={r.splitHold}
                      pauseCause={r.error === undefined ? r.pauseCause : undefined}
                      note={r.error === undefined && r.blocked ? blockedText(t, r.blocked) : null}
                    />
                  </Td>
                  {r.error === undefined ? <FigureCells row={r} view={view} strategy={g.strategy} /> : (
                    <Td colSpan={6} className="text-warning">
                      <span data-testid={`dashRowError-${g.strategy}-${r.id}`}>{t('dash.rowUnreadable')}</span>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </section>
  );
}

/** A 200 that is not the dashboard (see `isDashboard`): worded on its own, not as "The request failed (http-200)". */
const isMalformed = (failure: unknown): boolean => failure instanceof ApiError && failure.status === 200;

export function DashboardPage() {
  const t = useT();
  const { data: read, error, failure, loading, reload } = useAsync(() => dashboardApi.get(), []);
  const [reloading, setReloading] = useState(false);
  // The last good read is kept for a silent reload, but not shown beside the error of a failed one.
  const data = error === undefined ? read : undefined;
  const reloadNow = async () => {
    setReloading(true);
    try {
      await reload();
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="dashboard-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('dash.title')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          {data?.closeDate && (
            <span data-testid="dashClosesOf" className="text-sm text-muted-foreground">
              {t('dash.closesOf', { date: isoDate(data.closeDate) })}
            </span>
          )}
          {data?.closeDate && data.closesBehind && (
            <span data-testid="dashClosesBehind" role="status" className="text-sm text-warning">
              {t('dash.closesBehind')}
            </span>
          )}
          <Button data-testid="dashReload" busy={reloading} onClick={() => void reloadNow()}>
            {t('dash.reload')}
          </Button>
        </div>
      </div>
      {data?.closeDate && (
        <p data-testid="dashClosesHint" className="text-xs text-muted-foreground">
          {t('dash.closesHint')}
        </p>
      )}

      {loading ? (
        <Card>
          <Spinner />
        </Card>
      ) : error ? (
        <Card>
          <div className="flex items-center gap-3">
            <ErrorNote message={isMalformed(failure) ? t('dash.malformed') : error} />
            <Button busy={reloading} onClick={() => void reloadNow()}>
              {t('retry')}
            </Button>
          </div>
        </Card>
      ) : (
        data?.groups.map((g) => <GroupCard key={g.strategy} group={g} />)
      )}
    </div>
  );
}
