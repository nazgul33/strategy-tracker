// VR pending views for the tests of the Pending tab and the VR Pending page: a view answer built from waiting rows, as the server builds one
// with no booked fill beside them, and the fetch-stub routes of the page. Pure data, no runtime imports from the DOM.
import type { VrPendingDto } from '../api.vr.types';
import type { PressResultWire, ViewAnswerWire, ViewGroupWire, ViewTagWire } from '../components/pending/pendingViewTypes';
import { dayResult } from './pendingReviewPage';
import { groupWire, lineWire, myr, sideWire } from './pendingView';
import { VR_PENDING, VR_SUMMARY, VR_SUMMARY_FRESH } from './vr';

export interface VrViewOptions {
  /** A closed run: every box is greyed `run-closed`. */
  closed?: boolean;
  /** The view's today (default 2026-12-09): a row dated after it is greyed `after-today`. */
  today?: string;
}

function tagsOf(r: VrPendingDto, day: string, shot: number): ViewTagWire[] {
  const tags: ViewTagWire[] = [];
  if (r.dupPrice !== null) tags.push({ t: 'mark', price: r.dupOf?.price ?? r.dupPrice, kind: r.dupOf?.kind ?? null, on: r.dupOf?.on ?? null, shares: r.dupOf?.shares ?? null, ...(r.dupOf?.orderPrice == null ? {} : { orderPrice: r.dupOf.orderPrice }) });
  if (r.edited) tags.push({ t: 'edited' });
  if (!r.dateRead) tags.push({ t: 'undated', day, shot, placed: false });
  return tags;
}

/**
 * The groups of `rows` as the view route answers them when no booked fill is beside them: one group per day and side, oldest day first, buys
 * before sells, every row a `new` line. With no right side no mark is explained (decision 14), so a marked or undated row is hand only, and no fill
 * is there to be `from-screenshot` (decision 16); a row dated after today, or of a closed run, is greyed. The
 * version follows the rows, so a view of other rows reads differently.
 */
export function vrGroupsOf(rows: readonly VrPendingDto[], runId = 5, { closed = false, today = '2026-12-09' }: VrViewOptions = {}): ViewGroupWire[] {
  const keys = [...new Set(rows.map((r) => `${r.filledOn}:${r.side}`))].sort();
  return keys.map((key) => {
    const mine = rows.filter((r) => `${r.filledOn}:${r.side}` === key);
    const captures = [...new Set(mine.map((r) => r.captureId))];
    return groupWire(key, runId, {
      version: `${runId}|${mine.map((r) => [r.id, r.shares, r.price, r.fee, r.orderPrice, r.edited, closed].join(',')).join('|')}`,
      shots: captures.map((captureId, i) => ({ ordinal: i + 1, captureId, rows: mine.filter((r) => r.captureId === captureId).length })),
      lines: mine.map((r) => {
        const shot = captures.indexOf(r.captureId) + 1;
        return lineWire(
          'new',
          sideWire(`L${r.id}`, {
            side: r.side, filledOn: r.filledOn, orderPrice: r.orderPrice, shares: r.shares, price: r.price, fee: r.fee, shot, source: 'screenshot',
            captureId: r.captureId, hasImage: r.hasImage, imageKept: r.imageKept, edited: r.edited, tags: tagsOf(r, r.filledOn, shot),
            handOnly: !r.dateRead ? 'undated' : r.dupPrice !== null ? 'marked' : null,
            disabled: closed ? 'run-closed' : r.filledOn > today ? 'after-today' : null,
          }),
          null,
        );
      }),
    });
  });
}

export const vrViewOf = (rows: readonly VrPendingDto[], runId = 5, opts: VrViewOptions = {}): ViewAnswerWire => ({
  today: opts.today ?? '2026-12-09',
  groups: vrGroupsOf(rows, runId, opts),
});

/**
 * A view with booked fills beside the rows: on 2026-12-08 a new buy (L31) and a buy that updates the booked fill R12 (L32); on 2026-12-09 a sell
 * that is booked already (L33 and R13, a `same` line); on 2026-12-10 a marked buy (L34), hand only.
 */
export const VR_REVIEW: ViewAnswerWire = {
  today: '2026-12-10',
  groups: [
    groupWire('2026-12-08:buy', 5, {
      version: 'a1b2c3d4e5f60718',
      shots: [{ ordinal: 1, captureId: 9, rows: 2 }],
      lines: [
        lineWire('new', sideWire('L31', { shot: 1, shares: 3, price: myr('44.39'), orderPrice: myr('44.39'), source: 'screenshot', captureId: 9, hasImage: true }), null),
        lineWire(
          'update',
          sideWire('L32', {
            shot: 1, shares: 4, orderedShares: 4, price: myr('43.66'), orderPrice: myr('43.66'), source: 'screenshot', captureId: 9, hasImage: true,
            tags: [{ t: 'mark', price: myr('43.66'), kind: 'booked', on: '2026-12-08', shares: 3 }],
          }),
          sideWire('R12', { shares: 3, price: myr('43.66'), orderPrice: myr('43.66'), fee: 9, source: 'screenshot' }),
          { shares: [3, 4] },
        ),
      ],
    }),
    groupWire('2026-12-09:sell', 5, {
      version: 'b2c3d4e5f6071829',
      shots: [{ ordinal: 1, captureId: 10, rows: 1 }],
      lines: [
        lineWire(
          'same',
          sideWire('L33', { side: 'sell', filledOn: '2026-12-09', shot: 1, shares: 2, price: myr('61.10'), orderPrice: myr('61.10'), source: 'screenshot', captureId: 10, hasImage: true, disabled: 'same' }),
          sideWire('R13', { side: 'sell', filledOn: '2026-12-09', shares: 2, price: myr('61.10'), fee: 9, source: 'typed', disabled: 'same' }),
        ),
      ],
    }),
    groupWire('2026-12-10:buy', 5, {
      version: 'c3d4e5f607182930',
      shots: [{ ordinal: 1, captureId: 10, rows: 1 }],
      lines: [
        lineWire(
          'new',
          sideWire('L34', {
            filledOn: '2026-12-10', shot: 1, shares: 3, price: myr('43.10'), source: 'screenshot', captureId: 10, hasImage: true, handOnly: 'marked',
            tags: [{ t: 'mark', price: myr('43.10'), kind: 'near-day', on: '2026-12-07', shares: 3 }],
          }),
          null,
        ),
      ],
    }),
  ],
};

/** What the press of `VR_REVIEW` as it opens answers: the buy day booked and replaced, the sell day cleared. */
export const VR_PRESSED: PressResultWire = {
  days: [
    dayResult('2026-12-08', ['2026-12-08:buy'], 'done', { booked: 2, deleted: 1 }),
    dayResult('2026-12-09', ['2026-12-09:sell'], 'done', { cleared: 1 }),
  ],
  ask: null,
};

// The routes of the VR Pending page: run 5 has two waiting rows, run 6 none, run 7 one (it is in the list only when a test puts it there).
export const run5 = { ...VR_SUMMARY, pendingCount: 2 };
export const run6 = { ...VR_SUMMARY_FRESH, pendingCount: 0 };
export const run7 = { ...VR_SUMMARY, id: 7, name: 'Old run', ticker: 'SOXL', pendingCount: 1 };

const viewRoute = (id: number, rows: readonly VrPendingDto[]) => ({
  url: `/api/vr/runs/${id}/pending/view`,
  gets: 0,
  status: 200,
  body: vrViewOf(rows, id) as unknown,
  get json(): unknown { this.gets += 1; return this.body; },
});

export const list = { url: '/api/vr/runs', status: 200, gets: 0, body: [run5, run6] as unknown, get json(): unknown { this.gets += 1; return this.body; } };
export const view5 = viewRoute(5, VR_PENDING.slice(0, 2));
export const view6 = viewRoute(6, []);
export const view7 = viewRoute(7, [VR_PENDING[2]!]);
export const press5 = { method: 'POST' as const, url: '/api/vr/runs/5/pending/confirm-checked', status: 200, json: { days: [], ask: null } as unknown };
export const press7 = { method: 'POST' as const, url: '/api/vr/runs/7/pending/confirm-checked', status: 200, json: { days: [], ask: null } as unknown };
export const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };

const rejected = { url: '/pending/rejected', json: [] as unknown };
const setAside = { url: '/pending/set-aside', json: [] as unknown };

// The bare list comes last: the stub matches by substring.
export const vrPendingRoutes = [press5, press7, reject, rejected, setAside, view5, view6, view7, list];

export function resetVrPendingRoutes(): void {
  list.status = 200;
  list.gets = 0;
  list.body = [run5, run6];
  for (const [view, id, rows] of [[view5, 5, VR_PENDING.slice(0, 2)], [view6, 6, []], [view7, 7, [VR_PENDING[2]!]]] as const) {
    view.gets = 0;
    view.status = 200;
    view.body = vrViewOf(rows, id);
  }
  for (const press of [press5, press7]) {
    press.status = 200;
    press.json = { days: [], ask: null };
  }
  reject.status = 204;
}
