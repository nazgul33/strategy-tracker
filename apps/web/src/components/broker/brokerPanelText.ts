// The words of an account run's Broker panel: the account, and one line per broker order, reservation and routing ask.
import type { BrokerAskDto, BrokerOrderDto, BrokerReservationDto, RunBrokerDto } from '../../api.runBroker.types';
import type { Translate } from '../../errortext';
import { isoDate } from '../../format';
import { myriadthsToUsdText, type BadgeTone } from '../../viewmodels';

type Priced = Pick<BrokerOrderDto, 'type' | 'price'>;

/** `Main US · Meritz · ****7801`, as Settings and the create forms label the account. */
export function brokerAccountText(account: RunBrokerDto['account'], t: Translate): string {
  return t('settings.accounts.label', { nickname: account.nickname, platform: t(`platform.${account.platform}`), last4: account.accountLast4 });
}

/** A broker price (myriadths on the wire) as `$20.00`: two decimals, and a third or fourth only when the price has them (`$0.688`). */
export function brokerPriceText(raw: string): string {
  const usd = myriadthsToUsdText(raw);
  if (usd === null) return '—';
  const [dollars, fraction] = usd.split('.') as [string, string];
  return `$${dollars.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.replace(/0{1,2}$/, '')}`;
}

/** The price an order line shows: none for an order at the market (now, at the open or at the close) or one that carries no price. */
function priceOf({ type, price }: Priced): string {
  return price === null || type === 'market' || type === 'moc' || type === 'moo' ? '' : brokerPriceText(price);
}

/** The side, shares, type and price every line starts with; a line without a price leaves no gap where it would be. */
const lineOf = (t: Translate, key: string, o: Priced & { side: 'buy' | 'sell'; shares: number }, rest: Record<string, string | number>): string =>
  t(key, { side: t(`broker.side.${o.side}`), shares: o.shares, type: t(`broker.type.${o.type}`), price: priceOf(o), ...rest }).replace(/ {2,}/g, ' ');

/** The line with the marker of a row that no run owns yet: `... · not assigned to a run yet`. */
const marked = (line: string, unrouted: boolean, t: Translate): string => (unrouted ? `${line} · ${t('broker.panel.unrouted')}` : line);

/** `Buy 3 sh LOC $20.00 · filled 3 · filled · by you` */
export function orderLine(order: BrokerOrderDto, t: Translate): string {
  return marked(
    lineOf(t, 'broker.panel.orderLine', order, {
      filled: order.filledShares,
      status: t(`broker.status.${order.status}`),
      origin: t(`broker.origin.${order.origin}`),
    }),
    order.unrouted,
    t,
  );
}

/** `for 2026-12-21` beside an order of another trading day than the panel's `day`; nothing for one of that day. */
export function orderDayText(order: Pick<BrokerOrderDto, 'tradeDate'>, day: string, t: Translate): string | null {
  return order.tradeDate && order.tradeDate !== day ? t('broker.panel.orderDay', { date: order.tradeDate }) : null;
}

/** `Buy 5 sh LOC $19.50 · 2026-12-14 to 2026-12-24 · filled 2`; a day the broker did not give is a dash. */
export function reservationLine(reservation: BrokerReservationDto, t: Translate): string {
  return marked(
    lineOf(t, 'broker.panel.reservationLine', reservation, {
      first: isoDate(reservation.startsOn),
      last: isoDate(reservation.endsOn),
      filled: reservation.filledShares,
    }),
    reservation.unrouted,
    t,
  );
}

/** `Order 1741400: Sell 10 sh TQQQ @ $60.02`: what filled, at the average price of its fills. An order with no broker number goes by its own id. */
export function askLine(ask: BrokerAskDto, t: Translate): string {
  return t('broker.panel.askLine', {
    orderNo: ask.brokerOrderNo ?? `#${ask.orderId}`,
    side: t(`broker.side.${ask.side}`),
    shares: ask.filledShares,
    ticker: ask.ticker,
    price: brokerPriceText(ask.avgPrice),
  });
}

export function liveTone(live: RunBrokerDto['live']): BadgeTone {
  if (live === 'up') return 'success';
  return live === 'down' ? 'warning' : 'neutral';
}

/** An order or a reservation that ended with nothing filled (cancelled, refused or expired): the list shows it dimmed. */
export function orderIsOver(o: Pick<BrokerOrderDto, 'status' | 'filledShares'>): boolean {
  return o.filledShares === 0 && (o.status === 'cancelled' || o.status === 'refused' || o.status === 'expired');
}
