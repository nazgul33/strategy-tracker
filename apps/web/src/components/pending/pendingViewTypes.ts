// The wire shapes of the pending view and of the "Confirm checked" press (spec D4, D12, D18 to D21). They mirror
// `apps/server/src/domain/pending-view.ts` and `apps/server/src/domain/pending-press.ts` with every bigint (a price in myriadths)
// as a decimal string, as the rest of the web's wire types write it.
import type { LineKind } from '@st/core/pending-pairing';

export type { LineKind };
export type SideWire = 'buy' | 'sell';
export type DisabledWire = 'same' | 'after-today' | 'cycle-closed' | 'missing' | 'ticker-mismatch' | 'correction-stale' | 'correction-unpaired' | 'run-closed' | 'not-last' | 'no-fill-price';
export type HandOnlyWire = 'marked' | 'undated' | 'not-judged' | 'crossed' | 'assumed-day-fill' | 'from-screenshot' | 'from-broker' | 'linked-elsewhere';

export type ViewTagWire =
  | { t: 'ib-label'; label: string; planShares: number | null }
  | { t: 'books-as'; kind: string | null }
  | { t: 'grown'; from: number }
  | { t: 'matches-order' }
  | { t: 'merge-hint' }
  | { t: 'needs-bucket' }
  | { t: 'mark'; price: string; kind: string | null; on: string | null; shares: number | null; /** The cited entry's order price (VR); left out when it has none. */ orderPrice?: string; /** The group's right side holds the fill the mark cites: the mark is a note, not a hand-only reason. */ explained?: true }
  | { t: 'edited' }
  | { t: 'undated'; day: string; /** 0 for a row with no screenshot. */ shot: number; placed: boolean }
  | { t: 'ib-order'; side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; /** null for a market-on-close order. */ price: string | null; shares: number; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | null; fillPrice: string | null }
  | { t: 'saved-kind'; kind: string }
  | { t: 'assumed'; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed'; type: 'loc' | 'moc' | 'limit'; kind: string; closeSays: 'at-close' | 'close-le-limit' | 'high-lt-limit' | null };

/** One bucket of an MR row's choices (the server's `BucketChoice`): `index` is the 0-based bucket index, the web shows it plus one; prices in myriadths as strings. */
export interface BucketChoiceWire {
  index: number;
  shares: number;
  buyPrice: string;
  boughtOn: string;
  target: string | null;
  stop: string | null;
  matchesOrder: boolean;
}

/** An MR left row's bucket choices, as the pending route lists them. */
export interface MrPickWire { needsBucket: boolean; held: BucketChoiceWire[]; mergeable: BucketChoiceWire[]; empty: number[] }

export interface ViewSideWire {
  /** `L<rowId>` | `C<correctionId>` | `A<bookIndex>` | `R<fillId>` */
  key: string;
  side: SideWire;
  filledOn: string;
  orderPrice: string | null;
  orderType: string | null;
  shares: number;
  orderedShares: number | null;
  /** The fill price (myriadths); null for an assumed order with no fill price. */
  price: string | null;
  /** Cents; null = "auto". */
  fee: number | null;
  shot: number | null;
  badge: 'assumed' | null;
  source: 'screenshot' | 'typed' | 'assumed' | 'broker' | null;
  /** An MR booked fill's bucket, 0-based as stored; the web shows it plus one. */
  bucket: number | null;
  captureId: number | null;
  hasImage: boolean;
  imageKept: boolean;
  edited: boolean;
  tags: ViewTagWire[];
  handOnly: HandOnlyWire | null;
  disabled: DisabledWire | null;
  notAlone: 'not-last' | null;
  /** MR left only. */
  pick?: MrPickWire;
}

/** shares [booked, screenshot]; fill = left price - right price; fee [booked, screenshot]; apart = |left price - right price| (differs only). Prices in myriadths as strings. */
export interface PairNoteWire { shares?: [number, number]; fill?: string; fee?: [number | null, number | null]; apart?: string }

export interface ViewLineWire { kind: LineKind; left: ViewSideWire | null; right: ViewSideWire | null; note: PairNoteWire | null }

/** D11: a new row whose nearest free fill was skipped because the line would cross `crosses`. */
export interface PairWhyWire { left: string; nearest: string; crosses: { left: string; right: string } }

export interface ReplacedOrderWire { side: SideWire; type: 'loc' | 'moc' | 'limit'; kind: string; price: string | null; shares: number; filled: boolean }

export interface AssumedHeadWire {
  close: string | null;
  high: string | null;
  flag: string | null;
  notCountedYet: boolean;
  nothing: { handOnly: HandOnlyWire | null; byNew: boolean };
}

export interface ViewGroupWire {
  /** `${day}:${side}`, or `${day}` for IB. */
  key: string;
  runId: number;
  day: string;
  side: SideWire | null;
  version: string;
  shots: { ordinal: number; captureId: number; rows: number }[];
  lines: ViewLineWire[];
  why: PairWhyWire[];
  beforeCycle: boolean;
  /** IB assumed day with no screenshot rows. */
  assumed: AssumedHeadWire | null;
  replaced: ReplacedOrderWire[];
  unmatched: ReplacedOrderWire[];
}

/** `GET /api/vr/runs/:id/pending/view`, `GET /api/ib/runs/:id/pending/view`. */
export interface ViewAnswerWire { today: string; groups: ViewGroupWire[] }
/** `GET /api/mr/pending/view`. */
export interface MrViewAnswerWire {
  today: string;
  runs: { runId: number; name: string; ticker: string; status: string; costPpm: number; held: { buckets: number; total: number; shares: number } | null; groups: ViewGroupWire[] }[];
}

export interface TakeTickWire { key: string; bucketIdx?: number | null; bucketIntent?: 'start' | 'add' | null }
export interface PressGroupWire {
  day: string;
  side: SideWire | null;
  version: string;
  take: TakeTickWire[];
  delete: string[];
  settle: { filled: number[] } | null;
  keep: string[];
}
/** What the owner accepted for one day (IB). `acceptCycleEnd` is the token of the cycle-end ask: the server reads nothing else as an acceptance. */
export interface PressAcceptWire { day: string; acceptCycleEnd?: string; acceptEarlyLoss?: boolean; rebookLater?: boolean }
export interface PressBodyWire { groups: PressGroupWire[]; accept?: PressAcceptWire | null }

export interface RefusedKeyWire { key: string; error: string; by?: string; on?: string; closedOn?: string; endsOn?: string; days?: { date: string; why: string; flag?: string }[] }
export type DayStatusWire = 'done' | 'refused' | 'stale' | 'not-run';
export interface DayResultWire {
  day: string;
  groups: string[];
  status: DayStatusWire;
  booked: number;
  deleted: number;
  cleared: number;
  applied: number;
  settled: number;
  refused: RefusedKeyWire[];
  /** The code of a refused day as a whole; set whenever the status is `refused`. */
  error?: string;
}
/** A day an accepted cycle end books as assumed, with its fills: the server's `IbCycleEndBookDay`, a price as a decimal string. */
export interface IbCycleEndBookDayWire { date: string; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: string }[] }
/** `later`: the body's days after the asking day. `moves`: the stored ids of the fills a `rebookLater` repeat moves into the next cycle (the rebook path only). */
export type IbAskWire =
  | { day: string; kind: 'cycle-end'; endsOn: string; seq: number; book: IbCycleEndBookDayWire[]; token: string; leaves: string[]; later: string[]; moves?: number[] }
  | { day: string; kind: 'early-loss'; dates: string[] }
  | { day: string; kind: 'rebook-later'; endsOn: string; later: string[]; moves?: number[] };
export interface PressResultWire { days: DayResultWire[]; ask: IbAskWire | null; resent?: boolean; delivered?: boolean }
