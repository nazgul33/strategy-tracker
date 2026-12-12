// One simulated day opened: the state the plan was computed from, the orders with what happened to each, the explanation and the books at
// the end of the day. `read` gives the day's detail; it is asked once per mount.
import type { IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import { centsUsd, priceUsd } from '../../../format';
import { useT } from '../../../i18n';
import { useAsync } from '../../hooks';
import { Button, EmptyNote, ErrorNote, Spinner } from '../../ui';
import { IbAssumedDayTable } from '../IbAssumedDayTable';
import { assumedFlagText } from '../ibAssumedText';
import { IbExplain } from '../IbExplain';
import { IbLogState } from '../IbLogState';
import { IbOrderTable } from '../IbOrderTable';
import { ibSimFailure } from './ibSimErrors';
import { simDayShown } from './ibSimText';

function Opened({ day }: { day: IbSimDayDetailDto }) {
  const t = useT();
  const steps = [...day.explain, ...day.assumedExplain];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <div data-testid={`ibSimDayState-${day.date}`}>
          <IbLogState state={day.state} title={t('ib.sim.stateTitle')} simulated />
        </div>
        <section data-testid={`ibSimDayOrders-${day.date}`} className="space-y-1">
          <h4 className="text-sm font-semibold">{t('ib.sim.ordersTitle')}</h4>
          {day.assumed !== null && day.assumed.flag === null ? (
            <IbAssumedDayTable day={day.assumed} />
          ) : day.orders.length === 0 ? (
            <EmptyNote>{t('ib.logNoOrders')}</EmptyNote>
          ) : (
            <IbOrderTable orders={day.orders} />
          )}
          {day.flag !== null && (
            <p data-testid={`ibSimDayFlag-${day.date}`} className="text-sm text-warning">
              {assumedFlagText(t, day.flag)}
            </p>
          )}
        </section>
      </div>
      <div className="space-y-2">
        {steps.length > 0 && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">{t('ib.explainTitle')}</h4>
            <IbExplain steps={steps} />
          </section>
        )}
        <p data-testid={`ibSimDayEnd-${day.date}`} className="text-sm text-muted-foreground">
          {t('ib.sim.endOfDay', { shares: day.shares, avg: priceUsd(day.avg), cash: centsUsd(day.cashCents) })}
        </p>
      </div>
    </div>
  );
}

export function IbSimDayDetail({ day, read }: { day: IbSimDayDto; read: (date: string) => Promise<IbSimDayDetailDto> }) {
  const t = useT();
  const { data, loading, failure, reload } = useAsync(() => read(day.date), [day.date]);
  if (data) return <Opened day={simDayShown(data)} />;
  if (loading) return <Spinner />;
  return (
    <div className="flex items-center gap-3">
      <ErrorNote message={ibSimFailure(t, failure).text} />
      <Button onClick={() => void reload()}>{t('retry')}</Button>
    </div>
  );
}
