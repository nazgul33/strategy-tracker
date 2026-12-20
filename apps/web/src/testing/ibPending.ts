// Waiting screenshot fills of an IB run (wire-shaped: prices are myriadth strings, a fee is cents), and the pending view the server builds from
// them and from a run's assumed days. Pure data, apart from the fetch-stub routes of the Pending tab at the end.
// The day is 2026-12-07, the order day 2026-12-08 (`IB_DETAIL`), so a row dated 2026-12-09 is dated after today.
import type { IbPendingLabel, IbPendingOrderDto } from '../api.ib.pending.types';
import type { IbAssumedDayDto, IbAssumedRowDto, IbOrderKind, IbSide } from '../api.ib.types';
import type { ReplacedOrderWire, ViewAnswerWire, ViewGroupWire, ViewLineWire, ViewTagWire } from '../components/pending/pendingViewTypes';
import { groupWire, lineWire, sideWire } from './pendingView';

/** A waiting row as the tests state it: what the server knows of it. The view shows it as a line, with its matched order and its saved kind as the tags `ib-order` and `saved-kind`. */
export interface IbPendingFixture {
  id: number;
  captureId: number;
  side: IbSide;
  shares: number;
  price: string;
  /** null = computed from the cycle's cost rate when it is confirmed. */
  fee: number | null;
  filledOn: string;
  /** false = the screenshot showed no date and the reading day was used. */
  dateRead: boolean;
  dateAfterToday: boolean;
  /** Price of the fill it may duplicate: the stored mark, or one worked out when the row is read. */
  dupPrice: string | null;
  /** The order price read from the screenshot; null when it had none. */
  orderPrice: string | null;
  hasImage: boolean;
  /** The row's screenshot is kept for review: a reject or an edited confirm of this row asks nothing about keeping. */
  imageKept: boolean;
  /** True when the owner changed the row's side, shares, price, date or fee since it arrived. */
  edited: boolean;
  createdAt: string;
  label: IbPendingLabel;
  order: IbPendingOrderDto | null;
  /** Dated in a cycle that has ended: it can no longer be booked (Edit and Reject stay). */
  cycleClosed: boolean;
  /** The order kind the owner saved on the row; null for none. Labels do not read it. */
  orderKind: IbOrderKind | null;
  /** The kind a confirm books: the saved kind, else the matched order's kind, else none. */
  bookKind: IbOrderKind | null;
  /** The shares already booked for the order this marked row re-reads with more shares; null for none. A hint only. */
  grownFrom: number | null;
}

const ORDER_MAIN: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' };
const ORDER_AVERAGE: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'average', price: '608600', shares: 5, outcome: 'filled', fillPrice: '600000' };
const ORDER_BOOKED: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'ladder', price: '555500', shares: 1, outcome: 'filled', fillPrice: '555500' };

const base = {
  captureId: 9,
  fee: null,
  filledOn: '2026-12-07',
  dateRead: true,
  dateAfterToday: false,
  dupPrice: null,
  hasImage: true,
  imageKept: false,
  edited: false,
  createdAt: '2026-12-08 08:00:00',
  order: null,
  cycleClosed: false,
  orderKind: null,
  bookKind: null,
  grownFrom: null,
} satisfies Partial<IbPendingFixture>;

/** One row per label: 41 as expected, 42 differs, 43 already booked, 44 not expected, 45 no orders, 46 not checked. */
export const IB_PENDING_BY_LABEL: Record<IbPendingLabel, IbPendingFixture> = {
  'as-expected': { ...base, id: 41, side: 'buy', shares: 3, price: '600000', orderPrice: '718000', label: 'as-expected', order: ORDER_MAIN, bookKind: 'main' },
  differs: { ...base, id: 42, side: 'buy', shares: 4, price: '600000', orderPrice: '608600', label: 'differs', order: ORDER_AVERAGE, bookKind: 'average' },
  'already-booked': { ...base, id: 43, side: 'buy', shares: 1, price: '555500', orderPrice: '555500', label: 'already-booked', order: ORDER_BOOKED, bookKind: 'ladder' },
  'not-expected': { ...base, id: 44, side: 'sell', shares: 2, price: '640000', orderPrice: null, label: 'not-expected' },
  'no-orders': { ...base, id: 45, side: 'buy', shares: 2, price: '600000', orderPrice: null, filledOn: '2026-12-04', label: 'no-orders' },
  'not-checked': { ...base, id: 46, side: 'buy', shares: 2, price: '600000', orderPrice: null, filledOn: '2026-12-05', label: 'not-checked' },
};

/** As expected, but it may duplicate a fill booked since the row arrived (the price of that fill). */
export const IB_PENDING_MARKED: IbPendingFixture = { ...IB_PENDING_BY_LABEL['as-expected'], id: 47, dupPrice: '600000' };

/** The screenshot showed no date: the reading day was used, so no button ticks it. */
export const IB_PENDING_UNDATED: IbPendingFixture = { ...IB_PENDING_BY_LABEL['as-expected'], id: 48, dateRead: false, fee: 9 };

/** Dated after the order day, so it cannot be confirmed. */
export const IB_PENDING_FUTURE: IbPendingFixture = {
  ...base,
  id: 49,
  captureId: 10,
  side: 'buy',
  shares: 3,
  price: '600000',
  orderPrice: null,
  filledOn: '2026-12-09',
  dateAfterToday: true,
  label: 'no-orders',
  createdAt: '2026-12-08 08:05:00',
};

/** As expected, after the owner changed its shares: not part of `IB_PENDING`. */
export const IB_PENDING_EDITED: IbPendingFixture = { ...IB_PENDING_BY_LABEL['as-expected'], id: 50, shares: 2, edited: true };

/** Dated in a cycle that has ended: its box is greyed, not part of `IB_PENDING`. */
export const IB_PENDING_CLOSED: IbPendingFixture = { ...IB_PENDING_BY_LABEL['as-expected'], id: 51, filledOn: '2026-12-03', cycleClosed: true };

/** Every fixture row in the order the server shows them: by day, then id. */
export const IB_PENDING: IbPendingFixture[] = [
  IB_PENDING_BY_LABEL['no-orders'],
  IB_PENDING_BY_LABEL['not-checked'],
  IB_PENDING_BY_LABEL['as-expected'],
  IB_PENDING_BY_LABEL.differs,
  IB_PENDING_BY_LABEL['already-booked'],
  IB_PENDING_BY_LABEL['not-expected'],
  IB_PENDING_MARKED,
  IB_PENDING_UNDATED,
  IB_PENDING_FUTURE,
];

/** The labels of an upload that took in one row of each. */
export const IB_LABEL_COUNTS: Record<IbPendingLabel, number> = {
  'as-expected': 1,
  differs: 1,
  'already-booked': 1,
  'not-expected': 1,
  'no-orders': 1,
  'not-checked': 1,
};

export const NO_LABELS: Record<IbPendingLabel, number> = {
  'as-expected': 0,
  differs: 0,
  'already-booked': 0,
  'not-expected': 0,
  'no-orders': 0,
  'not-checked': 0,
};

type AssumedTag = Extract<ViewTagWire, { t: 'assumed' }>;

/** What the day's prices say of an assumed order, as the server words it for the view. */
function closeSays(row: IbAssumedRowDto, high: string | null): AssumedTag['closeSays'] {
  if (row.outcome === 'filled' && row.type === 'moc') return 'at-close';
  if (row.outcome === 'filled' && row.type === 'loc' && row.side === 'buy') return 'close-le-limit';
  if (row.type !== 'limit' || row.side !== 'sell') return null;
  if (row.outcome === 'not-filled') return 'high-lt-limit';
  return row.outcome === 'uncertain' && high !== null && row.price !== null && BigInt(high) < BigInt(row.price) ? 'high-lt-limit' : null;
}

const saysNotFilled = (row: IbAssumedRowDto, high: string | null): boolean =>
  row.outcome === 'not-filled' || row.outcome === 'not-placed' || (row.outcome === 'uncertain' && closeSays(row, high) === 'high-lt-limit');

const ordersOf = (day: IbAssumedDayDto): IbAssumedRowDto[] => day.book ?? day.rows;

/** An assumed day with no waiting row: one `new` line per order (`A<index>`), none for an order whose fill is booked. */
function assumedGroup(day: IbAssumedDayDto, runId: number, notCountedYet: boolean): ViewGroupWire {
  // The server's rule: New may tick an order only when the close judges every order of the day.
  const judged = day.flag === null && day.close !== null
    && ordersOf(day).every((o) => (o.outcome === 'booked' ? true : o.outcome === 'filled' ? o.fillPrice !== null : saysNotFilled(o, day.high)));
  const lines = ordersOf(day).flatMap((row, index): ViewLineWire[] => {
    if (row.outcome === 'booked') return [];
    const price = row.fillPrice ?? row.price;
    return [
      lineWire(
        'new',
        sideWire(`A${index}`, {
          side: row.side, filledOn: day.date, orderPrice: row.price, orderType: row.type, shares: row.shares, price, fee: row.feeCents, badge: 'assumed', source: 'assumed',
          tags: [{ t: 'assumed', outcome: row.outcome, type: row.type, kind: row.kind, closeSays: closeSays(row, day.high) }],
          handOnly: !judged || row.outcome !== 'filled' ? 'not-judged' : null,
          disabled: price === null ? 'no-fill-price' : null,
        }),
        null,
      ),
    ];
  });
  return groupWire(day.date, runId, {
    version: `a|${day.date}|${day.close}|${day.high}|${day.flag}|${ordersOf(day).map((o) => `${o.outcome}${o.shares}`).join(',')}`,
    lines,
    assumed: {
      close: day.close, high: day.high, flag: day.flag, notCountedYet,
      nothing: { handOnly: day.flag === null ? null : 'not-judged', byNew: day.flag === null && day.close !== null && ordersOf(day).every((o) => saysNotFilled(o, day.high)) },
    },
  });
}

function rowTags(r: IbPendingFixture, shot: number): ViewTagWire[] {
  const planShares = r.label === 'differs' && r.order !== null && r.order.shares !== r.shares ? r.order.shares : null;
  const tags: ViewTagWire[] = [{ t: 'ib-label', label: r.label, planShares }, { t: 'books-as', kind: r.bookKind }];
  if (r.grownFrom !== null) tags.push({ t: 'grown', from: r.grownFrom });
  if (r.dupPrice !== null) tags.push({ t: 'mark', price: r.dupPrice, kind: null, on: null, shares: null });
  if (r.edited) tags.push({ t: 'edited' });
  if (!r.dateRead) tags.push({ t: 'undated', day: r.filledOn, shot, placed: false });
  if (r.order !== null) tags.push({ t: 'ib-order', ...r.order });
  if (r.orderKind !== null) tags.push({ t: 'saved-kind', kind: r.orderKind });
  return tags;
}

const replacedOf = (o: IbAssumedRowDto): ReplacedOrderWire => ({ side: o.side, type: o.type, kind: o.kind, price: o.price, shares: o.shares, filled: o.outcome === 'filled' });

/** A day with waiting rows and no booked fill beside them: every row a `new` line, buys first; with no right side no mark is explained (decision 14), so a marked row is hand only; the day's assumed orders, if any, as replaced. */
function rowsGroup(date: string, rows: readonly IbPendingFixture[], day: IbAssumedDayDto | null, runId: number): ViewGroupWire {
  const captures = [...new Set(rows.map((r) => r.captureId))];
  const line = (r: IbPendingFixture): ViewLineWire => {
    const shot = captures.indexOf(r.captureId) + 1;
    return lineWire(
      'new',
      sideWire(`L${r.id}`, {
        side: r.side, filledOn: r.filledOn, orderPrice: r.orderPrice, shares: r.shares, price: r.price, fee: r.fee, shot, source: 'screenshot', captureId: r.captureId,
        hasImage: r.hasImage, imageKept: r.imageKept, edited: r.edited, tags: rowTags(r, shot),
        handOnly: !r.dateRead ? 'undated' : r.dupPrice !== null ? 'marked' : null,
        disabled: r.dateAfterToday ? 'after-today' : r.cycleClosed ? 'cycle-closed' : null,
      }),
      null,
    );
  };
  return groupWire(date, runId, {
    version: `r|${date}|${rows.map((r) => [r.id, r.side, r.shares, r.price, r.fee, r.label, r.bookKind, r.edited].join(',')).join('|')}`,
    shots: captures.map((captureId, i) => ({ ordinal: i + 1, captureId, rows: rows.filter((r) => r.captureId === captureId).length })),
    lines: [...rows.filter((r) => r.side === 'buy'), ...rows.filter((r) => r.side === 'sell')].map(line),
    replaced: day === null ? [] : ordersOf(day).map(replacedOf),
  });
}

export interface IbViewOptions {
  runId?: number;
  today?: string;
  /** The day whose close is not stored yet (it is one of `days`). */
  notCountedYet?: string | null;
}

/**
 * The view of a run as the route answers it with no booked fill on any of its days: one group per day that is an assumed day or has a waiting
 * row, oldest first. The version follows what a group shows, so a view of other rows or another assumption reads differently.
 */
export function ibViewOf(days: readonly IbAssumedDayDto[], rows: readonly IbPendingFixture[] = [], { runId = 5, today = '2026-12-10', notCountedYet = null }: IbViewOptions = {}): ViewAnswerWire {
  const dates = [...new Set([...days.map((d) => d.date), ...rows.map((r) => r.filledOn)])].sort();
  const groups = dates.map((date) => {
    const mine = rows.filter((r) => r.filledOn === date);
    const day = days.find((d) => d.date === date) ?? null;
    return mine.length === 0 ? assumedGroup(day!, runId, notCountedYet === date) : rowsGroup(date, mine, day, runId);
  });
  return { today, groups };
}

// The routes of the Pending tab: the view, the press (one answer per press from `answers`, in order), a reject and a saved edit.
export const ibTab = {
  view: { url: '/pending/view', status: 200, gets: 0, body: ibViewOf([]) as unknown, get json(): unknown { this.gets += 1; return this.body; } },
  press: {
    method: 'POST' as const, url: '/pending/confirm-checked', status: 200, answers: [] as unknown[],
    get json(): unknown { return this.answers.length > 0 ? this.answers.shift() : { days: [], ask: null }; },
  },
  reject: { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown },
  put: { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown },
};

export const ibTabRoutes = [ibTab.press, ibTab.reject, ibTab.put, ibTab.view];

/** What the tab's next reads answer: the view of these days and rows. */
export function setIbTab(days: readonly IbAssumedDayDto[], rows: readonly IbPendingFixture[] = [], opts: IbViewOptions = {}): void {
  ibTab.view.body = ibViewOf(days, rows, opts);
}

export function resetIbTab(): void {
  Object.assign(ibTab.view, { status: 200, gets: 0 });
  Object.assign(ibTab.press, { status: 200, answers: [] });
  Object.assign(ibTab.reject, { status: 204, json: undefined });
  Object.assign(ibTab.put, { status: 204, json: undefined });
  setIbTab([]);
}
