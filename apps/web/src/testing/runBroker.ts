// Fixtures of an account run's Broker panel (wire-shaped: prices are myriadths strings, stamps are plain UTC). Pure data, no runtime imports.
import type { BrokerAskDto, BrokerOrderDto, BrokerReservationDto, RunBrokerDto } from '../api.runBroker.types';
import type { Route } from './fetchStub';

/** The owner's LOC buy of the plan's values: 3 SOXL at $20.00, order 1741315, placed 09:40:05 New York on 2026-12-18, all filled. */
export function brokerOrder(over: Partial<BrokerOrderDto> = {}): BrokerOrderDto {
  return {
    id: 41, brokerOrderNo: '1741315', tradeDate: '2026-12-18', side: 'buy', type: 'loc', price: '200000', shares: 3, filledShares: 3,
    status: 'filled', origin: 'owner', placedAt: '2026-12-18 14:40:05', unrouted: false, ...over,
  };
}

/** A LOC buy reserved for 2026-12-14 to 2026-12-24: 5 at $19.50, 2 filled so far. */
export function brokerReservation(over: Partial<BrokerReservationDto> = {}): BrokerReservationDto {
  return {
    id: 51, brokerOrderNo: '7001', side: 'buy', type: 'loc', price: '195000', shares: 5, filledShares: 2,
    startsOn: '2026-12-14', endsOn: '2026-12-24', status: 'open', unrouted: false, ...over,
  };
}

/** The plan's limit sell that two runs could own: 10 TQQQ, order 1741400, 6 at $60.00 and 4 at $60.05 (average $60.02). */
export function brokerAsk(over: Partial<BrokerAskDto> = {}): BrokerAskDto {
  return { orderId: 42, brokerOrderNo: '1741400', ticker: 'TQQQ', side: 'sell', filledShares: 10, avgPrice: '600200', ...over };
}

/** A Manual run on `Main US · Meritz · ****7801` with nothing at the broker today. */
export function runBroker(over: Partial<RunBrokerDto> = {}): RunBrokerDto {
  return {
    account: { id: 3, nickname: 'Main US', platform: 'meritz', accountLast4: '7801' },
    level: 'manual', live: 'off', day: '2026-12-18', orders: [], reservations: [], asks: [], ...over,
  };
}

/** The route of a run's broker: an mPOP run by default. The run page routes list it before the bare run route, which would answer it. */
export const runBrokerRoute = (runId: number, broker: RunBrokerDto | null = null): Route => ({ url: `/api/runs/${runId}/broker`, json: { broker } });
