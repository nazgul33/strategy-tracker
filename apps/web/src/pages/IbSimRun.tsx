// The result of an Infinite Buying simulation (#/ib/sim/:id): the settings it ran with, six figures, the cycles and, opened from them, the
// days and what the plan of each day was.
import { ibSimApi, type IbSimApi } from '../api.ib.sim';
import type { IbSimDto } from '../api.ib.sim.types';
import { ApiError } from '../api.call';
import { useAsync } from '../components/hooks';
import { ppmPercent } from '../components/ib/ibText';
import { reverseInputText } from '../components/ib/reverseText';
import { IbSimCycleTable } from '../components/ib/sim/IbSimCycleTable';
import { ibSimFailure } from '../components/ib/sim/ibSimErrors';
import { SIM_TONE_CLASS, simPercentText } from '../components/ib/sim/ibSimText';
import { Button, Card, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { centsUsd, costPercentText, signedCentsUsd } from '../format';
import { useT } from '../i18n';
import type { Translate } from '../errortext';
import { toneFor } from '../viewmodels';

export interface IbSimRunPageProps {
  id: number;
  /** Injectable for tests; the real client by default. */
  sims?: Pick<IbSimApi, 'get' | 'days' | 'day'>;
}

function headLine(t: Translate, sim: IbSimDto): string {
  const s = sim.settings;
  return t('ib.sim.headLine', {
    from: sim.from,
    to: sim.to,
    pool: centsUsd(s.poolCents),
    splits: s.splits,
    volatility: ppmPercent(s.volatilityPpm),
    takeProfit: ppmPercent(s.takeProfitPpm),
    type: t(s.takeProfitType === 'loc' ? 'ib.takeProfitTypeLoc' : 'ib.takeProfitTypeNormal'),
    fee: costPercentText(sim.costPpm),
    compounding: t(s.compounding ? 'ib.sim.compoundingOn' : 'ib.sim.compoundingOff'),
  });
}

/** The note about 1-hour days: none when every day had 30-minute candles. */
function candleNote(t: Translate, sim: IbSimDto): string | null {
  const first30m = sim.figures.first30mDay;
  if (first30m === null) return t('ib.sim.noteNo30m');
  return first30m > sim.firstDay ? t('ib.sim.note1h', { date: first30m }) : null;
}

function Figure({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div data-testid={`ibSimFig-${id}`}>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{children}</div>
    </div>
  );
}

function Result({ sim }: { sim: IbSimDto }) {
  const t = useT();
  const f = sim.figures;
  const pool = sim.settings.poolCents;
  const note = candleNote(t, sim);
  return (
    <div className="space-y-4">
      <p data-testid="ibSimHead" className="text-sm text-muted-foreground">
        {headLine(t, sim)}
      </p>
      {typeof sim.settings.reverseAboveTenths === 'number' && (
        <p data-testid="ibSimReverseAbove" className="text-sm text-muted-foreground">
          {t('ib.sim.reverseAbove', { value: reverseInputText(sim.settings.reverseAboveTenths) })}
        </p>
      )}
      {sim.settings.reverseOnPrice === true && (
        <p data-testid="ibSimReversePrice" className="text-sm text-muted-foreground">
          {t('ib.sim.reversePrice')}
        </p>
      )}
      <Card>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Figure id="endValue" label={t('ib.sim.fig.endValue')}>
            {centsUsd(f.endValueCents)}
          </Figure>
          <Figure id="result" label={t('ib.sim.fig.result')}>
            <span className={SIM_TONE_CLASS[toneFor(f.resultCents)]}>
              {signedCentsUsd(f.resultCents)} ({simPercentText(f.resultCents, pool)})
            </span>
          </Figure>
          <Figure id="cycles" label={t('ib.sim.fig.cycles')}>
            {f.cycles} <span className="text-xs font-normal text-muted-foreground">{t('ib.sim.fig.cyclesEnded', { n: f.cyclesEnded })}</span>
          </Figure>
          <Figure id="deepestLoss" label={t('ib.sim.fig.deepestLoss')}>
            {f.deepestLossCents === null ? (
              <span className="text-muted-foreground">{t('ib.sim.fig.noLoss')}</span>
            ) : (
              <>
                <span className={SIM_TONE_CLASS.negative}>{simPercentText(f.deepestLossCents, pool)}</span>{' '}
                <span className="text-xs font-normal text-muted-foreground">{f.deepestLossOn}</span>
              </>
            )}
          </Figure>
          <Figure id="reverseDays" label={t('ib.sim.fig.reverseDays')}>
            {f.reverseDays}
          </Figure>
          <Figure id="fees" label={t('ib.sim.fig.fees')}>
            {centsUsd(f.feesCents)}
          </Figure>
        </div>
        {note !== null && (
          <p data-testid="ibSimNote" className="mt-3 text-xs text-muted-foreground">
            {note}
          </p>
        )}
        {sim.stopReason !== null && (
          <p data-testid="ibSimStopped" className="mt-3 text-sm text-warning">
            {t('ib.sim.stoppedNoFunds', { date: sim.stoppedOn ?? '' })}
          </p>
        )}
      </Card>
      <p className="text-sm">
        <a data-testid="ibSimAgain" href={`#/ib/sim?again=${sim.id}`} className="text-primary hover:underline">
          {t('ib.sim.again')}
        </a>
      </p>
    </div>
  );
}

export function IbSimRunPage({ id, sims = ibSimApi }: IbSimRunPageProps) {
  const t = useT();
  const { data, error, failure, loading, reload } = useAsync(() => sims.get(id), [id]);
  const notFound = failure instanceof ApiError && failure.code === 'not-found';

  return (
    <div className="space-y-4" data-testid="ib-sim-run-page">
      {data && (
        <h1 className="text-xl font-semibold">{t('ib.sim.runTitle', { id: data.id, ticker: data.ticker })}</h1>
      )}
      {loading && !data ? (
        <Spinner />
      ) : notFound ? (
        <div className="space-y-2">
          <EmptyNote>{t('ib.sim.notFound')}</EmptyNote>
          <p className="text-center text-sm">
            <a href="#/ib/sim" className="text-primary hover:underline">
              {t('ib.sim.backToList')}
            </a>
          </p>
        </div>
      ) : error ? (
        <div className="flex items-center gap-3">
          <ErrorNote message={ibSimFailure(t, failure).text} />
          <Button onClick={() => void reload()}>{t('retry')}</Button>
        </div>
      ) : data ? (
        <>
          <Result sim={data} />
          <Card>
            <IbSimCycleTable simId={data.id} cycles={data.cycles} sims={sims} />
          </Card>
        </>
      ) : null}
    </div>
  );
}
