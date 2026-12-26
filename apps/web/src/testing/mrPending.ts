// MR pending views for the tests of the MR Pending page and a run's Pending tab: a view answer of two runs as `GET /api/mr/pending/view` gives it,
// and the fetch-stub routes around it. Pure data, no runtime imports from the DOM.
import type { BucketChoiceWire, MrPickWire, MrViewAnswerWire, PressResultWire, ViewGroupWire, ViewSideWire } from '../components/pending/pendingViewTypes';
import { groupWire, lineWire, myr, sideWire } from './pendingView';

export const BUYS = '2026-12-08:buy';
export const SELLS = '2026-12-09:sell';

const choice = (index: number, shares: number, over: Partial<BucketChoiceWire> = {}): BucketChoiceWire => ({
  index, shares, buyPrice: myr('26.00'), boughtOn: '2026-12-01', target: null, stop: null, matchesOrder: false, ...over,
});
export const mrPick = (over: Partial<MrPickWire> = {}): MrPickWire => ({ needsBucket: false, held: [], mergeable: [], empty: [], ...over });

const row = (key: string, price: string, shares: number, over: Partial<ViewSideWire> = {}): ViewSideWire =>
  sideWire(key, { shot: 1, shares, price: myr(price), orderPrice: myr(price), source: 'screenshot', captureId: 9, hasImage: true, pick: mrPick(), ...over });
const fill = (key: string, price: string, shares: number, bucket: number, over: Partial<ViewSideWire> = {}): ViewSideWire =>
  sideWire(key, { shares, price: myr(price), orderPrice: myr(price), fee: 20, source: 'screenshot', bucket, ...over });

/** What a buy of run 12 may be booked to: add to bucket 2, or start bucket 5. */
export const BUY_PICK = mrPick({ mergeable: [choice(1, 40)], empty: [4] });

/**
 * Run 12's buys of 2026-12-08: a new buy (L41), a correction of the fill in bucket 4 (C7 and R10), a buy 0.02 from the fill in bucket 3
 * (L42 and R11, which is not the newest of its bucket) and a buy that is booked already (L43 and R12).
 */
export const MR_BUYS: ViewGroupWire = groupWire(BUYS, 12, {
  version: 'a1b2c3d4e5f60718',
  shots: [{ ordinal: 1, captureId: 9, rows: 3 }],
  lines: [
    lineWire('new', row('L41', '27.38', 36, { pick: BUY_PICK }), null),
    lineWire('update', sideWire('C7', { shot: 1, shares: 40, price: myr('27.10'), fee: 27, source: 'screenshot', captureId: 9, hasImage: true }), fill('R10', '27.10', 25, 3), { shares: [25, 40] }),
    lineWire('differs', row('L42', '27.10', 30, { pick: BUY_PICK, edited: true, tags: [{ t: 'edited' }] }), fill('R11', '27.12', 30, 2, { notAlone: 'not-last' }), { apart: '200' }),
    lineWire('same', row('L43', '26.60', 20, { disabled: 'same', pick: BUY_PICK }), fill('R12', '26.60', 20, 1, { disabled: 'same' })),
  ],
});

/** Run 12's sell of 2026-12-09, which two buckets could have sold: bucket 4 is the one whose order the screenshot showed. */
export const MR_SELLS: ViewGroupWire = groupWire(SELLS, 12, {
  version: 'b2c3d4e5f6071829',
  shots: [{ ordinal: 1, captureId: 10, rows: 1 }],
  lines: [
    lineWire(
      'new',
      row('L44', '30.10', 10, {
        side: 'sell', filledOn: '2026-12-09', captureId: 10, tags: [{ t: 'matches-order' }, { t: 'needs-bucket' }],
        pick: mrPick({ needsBucket: true, held: [choice(0, 10), choice(3, 10, { target: myr('30.10'), matchesOrder: true })] }),
      }),
      null,
    ),
  ],
});

/** Run 14's one buy, into an empty bucket. */
export const MR_OTHER: ViewGroupWire = groupWire(BUYS, 14, {
  version: 'c3d4e5f607182930',
  shots: [{ ordinal: 1, captureId: 11, rows: 1 }],
  lines: [lineWire('new', row('L51', '50.00', 5, { captureId: 11, hasImage: false, pick: mrPick({ empty: [0] }) }), null)],
});

export const run12 = { runId: 12, name: 'Semis', ticker: 'SOXL', status: 'active', costPpm: 700, held: { buckets: 2, total: 5, shares: 20 }, groups: [MR_BUYS, MR_SELLS] };
export const run14 = { runId: 14, name: 'Triple Q', ticker: 'TQQQ', status: 'active', costPpm: 0, held: null, groups: [MR_OTHER] };
export const mrViewOf = (...runs: MrViewAnswerWire['runs']): MrViewAnswerWire => ({ today: '2026-12-10', runs });

export const DONE: PressResultWire = { days: [], ask: null };

const viewRoute = (url: string, body: MrViewAnswerWire) => ({
  url, status: 200, gets: 0, body: body as unknown,
  get json(): unknown { this.gets += 1; return this.body; },
});

/** The view of one run (`?runId=12`), as a run's tab asks for it, and of every run, as the MR Pending page does. */
export const tabView = viewRoute('/api/mr/pending/view?runId=12', mrViewOf(run12));
export const pageView = viewRoute('/api/mr/pending/view', mrViewOf(run12, run14));
// The page no longer reads the runs: the tests assert 0 reads.
export const runsList = {
  url: '/api/mr/runs', status: 200, gets: 0,
  get json(): unknown { this.gets += 1; return [{ id: 12, costPpm: 700 }, { id: 14, costPpm: 0 }]; },
};
export const press12 = { method: 'POST' as const, url: '/api/mr/runs/12/pending/confirm-checked', status: 200, json: DONE as unknown };
export const press14 = { method: 'POST' as const, url: '/api/mr/runs/14/pending/confirm-checked', status: 200, json: DONE as unknown };
export const reject = { method: 'POST' as const, url: '/reject', status: 200, json: { ok: true } as unknown };
export const dismiss = { method: 'POST' as const, url: '/dismiss', status: 200, json: { ok: true } as unknown };
export const put = { method: 'PUT' as const, url: '/api/mr/pending/', status: 204, json: undefined as unknown };

// The one-run view comes before the view of every run, and both before the list of runs: the stub matches by substring.
export const mrPendingRoutes = [press12, press14, reject, dismiss, put, tabView, pageView, runsList];

export function resetMrPendingRoutes(): void {
  for (const route of [press12, press14]) Object.assign(route, { status: 200, json: DONE });
  for (const route of [reject, dismiss]) Object.assign(route, { status: 200, json: { ok: true } });
  Object.assign(put, { status: 204, json: undefined });
  Object.assign(tabView, { status: 200, gets: 0, body: mrViewOf(run12) });
  Object.assign(pageView, { status: 200, gets: 0, body: mrViewOf(run12, run14) });
  Object.assign(runsList, { status: 200, gets: 0 });
}
