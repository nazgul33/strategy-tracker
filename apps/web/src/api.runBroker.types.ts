// Wire types of the run broker routes (GET /api/runs/:id/broker, POST /api/runs/:id/broker/asks/:orderId), mirrored here as the web's own types.
// A price is bigint myriadths as a string; `placedAt` is a plain `YYYY-MM-DD HH:MM:SS` in UTC; a day is `YYYY-MM-DD`.

export type BrokerOrderStatusDto = 'asked' | 'sending' | 'open' | 'partly' | 'filled' | 'cancelling' | 'cancelled' | 'refused' | 'expired' | 'unknown';

export interface BrokerOrderDto {
  id: number;
  brokerOrderNo: string | null;
  tradeDate: string;
  side: 'buy' | 'sell';
  type: 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo' | 'other';
  price: string | null;
  shares: number;
  filledShares: number;
  status: BrokerOrderStatusDto;
  origin: 'app' | 'owner' | 'adopted';
  placedAt: string | null;
  /** No run owns the order yet; this run is one that could. */
  unrouted: boolean;
}

export interface BrokerReservationDto {
  id: number;
  brokerOrderNo: string | null;
  side: 'buy' | 'sell';
  type: BrokerOrderDto['type'];
  price: string | null;
  shares: number;
  filledShares: number;
  startsOn: string | null;
  endsOn: string | null;
  status: BrokerOrderStatusDto;
  /** No run owns the reservation yet; this run is one that could. */
  unrouted: boolean;
}

/** A filled order of the owner's that several runs could own: `avgPrice` is the average price of its fills. */
export interface BrokerAskDto {
  orderId: number;
  brokerOrderNo: string | null;
  ticker: string;
  side: 'buy' | 'sell';
  filledShares: number;
  avgPrice: string;
}

export interface RunBrokerDto {
  account: { id: number; nickname: string; platform: string; accountLast4: string };
  level: 'manual' | 'semi' | 'full';
  live: 'up' | 'down' | 'off';
  /** The panel's day, as the server worked it out. */
  day: string;
  orders: BrokerOrderDto[];
  reservations: BrokerReservationDto[];
  asks: BrokerAskDto[];
}

/** `before`: the ask was answered earlier (here or on Telegram), and `route` and `runId` are that answer's. */
export interface RouteAnswerDto {
  answered: 'now' | 'before';
  route: 'run' | 'personal';
  runId: number | null;
}
