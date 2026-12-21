// The two lists of an account run's Broker panel: today's orders at the broker and the reservations, one line each. Nothing here can be pressed.
import type { BrokerOrderDto, BrokerReservationDto } from '../../api.runBroker.types';
import { useStamp } from '../../displayZone';
import { useT } from '../../i18n';
import { orderIsOver, orderLine, reservationLine } from './brokerPanelText';

interface Row {
  id: number;
  line: string;
  /** Ended with nothing filled: shown dimmed. */
  over: boolean;
  /** The plain UTC stamp of the moment the order was placed. */
  placedAt?: string | null;
}

function Lines({ testId, rowTestId, title, empty, rows }: { testId: string; rowTestId: string; title: string; empty: string; rows: Row[] }) {
  const stamp = useStamp();
  return (
    <section data-testid={testId}>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((row) => {
            // The clock of the display zone; the whole stamp is the tooltip.
            const placed = row.placedAt ? stamp(row.placedAt) : '—';
            return (
              <li
                key={row.id}
                data-testid={`${rowTestId}-${row.id}`}
                data-over={row.over ? '' : undefined}
                className={`flex items-baseline justify-between gap-3 py-1.5 text-sm ${row.over ? 'text-muted-foreground' : ''}`}
              >
                <span data-line className="min-w-0 tabular-nums">
                  {row.line}
                </span>
                {placed !== '—' && (
                  <time dateTime={`${row.placedAt!.replace(' ', 'T')}Z`} title={placed} className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {placed.slice(11)}
                  </time>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function BrokerOrderList({ orders }: { orders: BrokerOrderDto[] }) {
  const t = useT();
  return (
    <Lines
      testId="brokerOrders"
      rowTestId="brokerOrder"
      title={t('broker.panel.orders')}
      empty={t('broker.panel.noOrders')}
      rows={orders.map((o) => ({ id: o.id, line: orderLine(o, t), over: orderIsOver(o), placedAt: o.placedAt }))}
    />
  );
}

export function BrokerReservationList({ reservations }: { reservations: BrokerReservationDto[] }) {
  const t = useT();
  return (
    <Lines
      testId="brokerReservations"
      rowTestId="brokerReservation"
      title={t('broker.panel.reservations')}
      empty={t('broker.panel.noReservations')}
      rows={reservations.map((r) => ({ id: r.id, line: reservationLine(r, t), over: orderIsOver(r) }))}
    />
  );
}
