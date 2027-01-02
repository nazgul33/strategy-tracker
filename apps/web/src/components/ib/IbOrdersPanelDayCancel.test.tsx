// IbOrdersPanel on a day whose list was voided: what it says of the voided orders while no new list stands, and what a new list replaces.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DETAIL, IB_RUN, ibDayCancel, ibPlan } from '../../testing/ib';
import { ibFixed, ibPart } from '../../testing/ibOrdersPanel';
import { CANCEL_LINES } from '../../testing/splitPause';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SPLIT = 'A stock split, or a price move like one, came after these orders went out, so they are void.';
const PAUSE = 'You paused the run after these orders went out, so they are void.';
const NONE = 'No orders went out for this day, and none are sent for it any more.';
const ABOVE = 'The orders to cancel are listed at the top of this page.';
const NEXT = {
  pause: 'Nothing more is sent for this day, even if you resume the run today.',
  fill: 'You have a fill of today, so no new list is made today. Place by hand what you still want. The next orders come on the next trading morning.',
  resume: 'A new list for today follows your answer or Resume, if the market is still open.',
  maybe: 'Unless a new list for today follows, the next orders come on the next trading morning.',
};

const PAUSED = { ...IB_RUN, status: 'paused' as const, pauseCause: 'split' as const };
const VOID_SPLIT = ibFixed({ cancelled: { cause: 'split', splitOn: '2026-12-08' } });
const VOID_PAUSE = ibFixed({ cancelled: { cause: 'pause' } });
const NO_PLAN = ibPlan({ blocked: 'paused', orders: [], explain: [] });

describe('IbOrdersPanel on a voided or replaced day', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (over: Partial<IbRunDetailDto>) => {
    await act(async () => root.render(null));
    await act(async () => root.render(React.createElement(IbOrdersPanel, { detail: { ...IB_DETAIL, sent: 'none', ...over }, onChanged: () => {} })));
    await h.flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const lines = () => [...container.querySelectorAll('[data-testid="cancelOrders"] li')].map((li) => li.textContent);
  const againLines = () => [...container.querySelectorAll('[data-testid="ibAgain"] li')].map((li) => li.textContent);

  beforeEach(() => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('points at the banner above, and carries the list itself where there is none', async () => {
    await render({ run: PAUSED, fixed: VOID_SPLIT, plan: NO_PLAN, dayCancel: ibDayCancel() });
    expect([text('ibCancelled'), text('ibCancelledAbove'), lines()]).toEqual([SPLIT, ABOVE, []]);
    await render({ run: { ...IB_RUN, status: 'paused' }, fixed: VOID_PAUSE, plan: NO_PLAN, dayCancel: ibDayCancel() });
    expect([text('ibCancelled'), text('ibCancelledAbove'), lines()]).toEqual([PAUSE, null, CANCEL_LINES]);
    await render({ run: IB_RUN, fixed: VOID_SPLIT, plan: NO_PLAN, dayCancel: ibDayCancel({ orders: [], unreadable: true }) });
    expect(text('ibCancelledAbove')).toBeNull();
    expect(text('cancelOrdersUnreadable')).toContain('cancel every open order of this run sent today');
    // the banner says that they cannot be read: nothing is "listed" there
    await render({ run: PAUSED, fixed: VOID_SPLIT, plan: NO_PLAN, dayCancel: ibDayCancel({ orders: [], unreadable: true }) });
    expect([text('ibCancelledAbove'), text('cancelOrdersUnreadable')]).toEqual([null, null]);
  });

  it('says which orders come next', async () => {
    const cases = [
      { name: 'his own pause', run: { ...IB_RUN, status: 'paused' as const }, fixed: VOID_PAUSE, dayCancel: ibDayCancel({ fillToday: true }), next: NEXT.pause },
      { name: 'a fill today', run: IB_RUN, fixed: VOID_SPLIT, dayCancel: ibDayCancel({ fillToday: true }), next: NEXT.fill },
      { name: 'a fill today on a run still paused', run: PAUSED, fixed: VOID_SPLIT, dayCancel: ibDayCancel({ fillToday: true }), next: 'You have a fill of today, so no new list is made today. Place by hand what you still want.' },
      { name: 'paused by the split', run: PAUSED, fixed: VOID_SPLIT, dayCancel: ibDayCancel(), next: NEXT.resume },
      { name: 'resumed', run: IB_RUN, fixed: VOID_SPLIT, dayCancel: ibDayCancel(), next: NEXT.maybe },
      { name: 'closed', run: { ...IB_RUN, status: 'closed' as const }, fixed: VOID_SPLIT, dayCancel: ibDayCancel(), next: null },
      // after the day's close the server answers no list any more
      { name: 'after the close', run: PAUSED, fixed: VOID_SPLIT, dayCancel: null, next: NEXT.resume },
    ];
    for (const c of cases) {
      await render({ run: c.run, fixed: c.fixed, plan: NO_PLAN, dayCancel: c.dayCancel });
      expect(text('ibCancelledNext'), c.name).toBe(c.next);
      expect(container.querySelector('table'), c.name).toBeNull();
    }
    expect([text('ibCancelled'), text('ibCancelledAbove'), lines()]).toEqual([SPLIT, null, []]);
  });

  it('a voided list with no orders says so and points at nothing', async () => {
    const empty = ibFixed({ parts: [ibPart('close', [])], cancelled: { cause: 'split', splitOn: '2026-12-08' } });
    for (const dayCancel of [ibDayCancel({ orders: [] }), null]) {
      await render({ run: PAUSED, fixed: empty, plan: NO_PLAN, dayCancel });
      expect([text('ibCancelledNone'), text('ibCancelled'), text('ibCancelledAbove'), text('ibCancelledNext')]).toEqual([NONE, null, null, null]);
    }
    // an earlier list that reached him had orders
    await render({ run: PAUSED, fixed: empty, plan: NO_PLAN, dayCancel: ibDayCancel() });
    expect([text('ibCancelled'), text('ibCancelledAbove')]).toEqual([SPLIT, ABOVE]);
  });

  it('a new list: what it replaces, what to cancel first, and what to do about a fill', async () => {
    await render({ fixed: ibFixed(), sent: 'same', dayCancel: ibDayCancel({ replacesAt: '04:30' }) });
    expect([...byId('ibAgain')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'These orders replace the list of 04:30 ET.',
      'Cancel first, if they are still at the broker:',
      'If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today.',
    ]);
    expect(againLines()).toEqual(CANCEL_LINES);
    expect(byId('ibAgain')!.compareDocumentPosition(container.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a new list that changes nothing, that replaces no order, or whose old list cannot be read', async () => {
    const paragraphs = () => [...byId('ibAgain')!.querySelectorAll('p')].map((p) => p.textContent);
    const same = ibDayCancel({ replacesAt: '04:30', same: true, orders: [] });
    await render({ fixed: ibFixed(), sent: 'same', dayCancel: same });
    expect(paragraphs()).toEqual([
      'These orders are the ones of the list of 04:30 ET: nothing changed.',
      'If one of them has filled, do not place the others again. Book the fill, and place by hand what you still want today.',
    ]);
    await render({ fixed: ibFixed({ parts: [ibPart('close', [])] }), sent: 'same', dayCancel: same });
    expect(paragraphs()).toEqual(['These orders are the ones of the list of 04:30 ET: nothing changed.']);
    await render({ fixed: ibFixed(), sent: 'same', dayCancel: ibDayCancel({ replacesAt: '04:30', orders: [] }) });
    expect(paragraphs()).toEqual(['These orders replace the list of 04:30 ET.']);
    await render({ fixed: ibFixed(), sent: 'same', dayCancel: ibDayCancel({ replacesAt: '04:30', orders: [], unreadable: true }) });
    expect(paragraphs()).toEqual([
      'These orders replace the list of 04:30 ET.',
      'The orders cannot be read back; cancel every open order of this run sent today.',
      'If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today.',
    ]);
  });
});
