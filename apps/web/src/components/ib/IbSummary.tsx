// The cycle line and the stats of an IB run. Position figures come from the plan (the morning's books the orders are
// based on); the value and the fees come from the books, which include fills dated on the order day. An early take-profit that is assumed
// counts in the books at once, the order day's own too, so the note about assumed fills follows `plan.early` as well as the assumed days.
import type { IbRunDetailDto } from '../../api.ib.types';
import { centsUsd, isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Stat } from '../ui';
import { modeText, ppmPercent, refSourceText } from './ibText';

export function IbSummary({ detail }: { detail: IbRunDetailDto }) {
  const t = useT();
  const { cycle, books, plan, lastClose } = detail;
  const reverse = plan.mode === 'reverse';

  return (
    <div data-testid="ibSummary" className="space-y-3">
      <p data-testid="ibCycleLine" className="text-sm text-muted-foreground">
        {t('ib.cycleLine', { seq: cycle.seq, start: isoDate(cycle.startDate) })}
      </p>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Stat label={t('ib.colMode')} value={modeText(t, plan.kind, plan.reverseDay)} />
        <Stat label={t('ib.colT')} value={plan.t} />
        {!reverse && (
          <Stat label={t('ib.statStar')} value={plan.starPpm === null ? '—' : `${ppmPercent(plan.starPpm)}%`} />
        )}
        <Stat label={t(reverse ? 'ib.statStarPriceReverse' : 'ib.statStarPrice')} value={priceUsd(plan.starPrice)} />
        <Stat label={t('ib.statAvg')} value={priceUsd(plan.avg)} />
        <Stat label={t('ib.colShares')} value={plan.shares} />
        <Stat label={t('ib.colCash')} value={centsUsd(plan.cashCents)} />
        <Stat label={t('ib.statSurplus')} value={centsUsd(books.surplusCents)} />
        <Stat label={t('ib.statPool')} value={centsUsd(cycle.poolCents)} />
        <Stat label={t('ib.statUnit')} value={centsUsd(plan.unitCents)} />
        <Stat label={t('ib.statFees')} value={centsUsd(books.runFeesCents)} />
        <Stat
          label={t('ib.colValue')}
          value={centsUsd(books.valueCents)}
          sub={
            lastClose === null ? undefined : t('ib.valueAt', { close: priceUsd(lastClose.close), date: isoDate(lastClose.date) })
          }
        />
        <Stat
          label={t('ib.statRef')}
          value={plan.ref === null ? '—' : priceUsd(plan.ref.price)}
          sub={plan.ref === null ? undefined : refSourceText(t, plan.ref.source)}
        />
      </div>
      {(plan.assumedDays.some((day) => day.flag === null && day.rows.some((row) => row.outcome === 'filled')) ||
        (plan.early ?? []).some((e) => e.why === 'assumed')) && (
        <p data-testid="ibAssumedIncluded" role="status" className="text-sm text-warning">
          {t('ib.assumedIncluded')}
        </p>
      )}
      {books.shares !== plan.shares && (
        <p data-testid="ibFillsTodayNote" role="status" className="text-sm text-muted-foreground">
          {t('ib.fillsTodayNote')}
        </p>
      )}
    </div>
  );
}
