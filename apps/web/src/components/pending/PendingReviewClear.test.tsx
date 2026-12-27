// "Confirm checked" with nothing ticked: it is on when the press would still send something, the clearing of `same` rows.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { dayResult, pendingReviewPage } from '../../testing/pendingReviewPage';
import { IB_FLAGGED_DAY, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import type { ViewGroupWire, ViewSideWire } from './pendingViewTypes';

GlobalRegistrator.register();

const page = await pendingReviewPage();
const { server, stubAdapter, open, settle, byId, query, box, click } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const fill = (key: string, over: Partial<ViewSideWire> = {}) => sideWire(key, { price: myr('29.90'), ...over });
const sameLine = (n: number, disabled: ViewSideWire['disabled'] = 'same') =>
  lineWire('same', fill(`L${n}`, { disabled }), fill(`R${n}`, { disabled }));
const newLine = (n: number, over: Partial<ViewSideWire> = {}) => lineWire('new', fill(`L${n}`, over), null);

/** MR and VR group by day and side, IB by day. */
const dayKey = (strategy: 'mr' | 'vr' | 'ib') => (strategy === 'ib' ? '2026-12-08' : '2026-12-08:buy');
const go = () => byId('xReviewConfirm') as HTMLButtonElement;
const state = () => [go().textContent, go().disabled];

describe('PendingReview: a view whose rows are already booked', () => {
  afterEach(() => page.unmount());

  for (const strategy of ['mr', 'vr', 'ib'] as const) {
    it(`${strategy}: one same row is cleared by the press, with nothing ticked`, async () => {
      const g = groupWire(dayKey(strategy), 3, { lines: [sameLine(1)] });
      await open([g], { adapter: stubAdapter({ strategy, press: page.press }) });
      expect(state()).toEqual(['Clear booked rows (1)', false]);

      await click(go());
      expect(byId(`confirmCheckedClears-3-${g.key}`).textContent).toBe('1 already booked: they leave the list');
      server.answers = [{ days: [dayResult(g.day, [g.key], 'done', { cleared: 1 })], ask: null }];
      server.groups = [];
      await click(byId('confirmCheckedGo'));
      await settle();

      expect(server.presses).toEqual([
        { runId: 3, body: { groups: [{ day: g.day, side: g.side, version: g.version, take: [], delete: [], settle: null, keep: [] }] } },
      ]);
      expect(server.reads).toBe(1);
      expect(query('xReviewEmpty')).not.toBeNull();
      expect(byId('confirmCheckedResult').getAttribute('role')).toBe('status');
      expect(byId(`confirmCheckedDay-3-${g.day}`).textContent).toBe(`${g.day}: Done · 1 cleared`);
      expect(query('confirmCheckedAlert')).toBeNull();
    });
  }

  it('counts the rows it would clear over every group', async () => {
    const groups = [
      groupWire('2026-12-08:buy', 3, { lines: [sameLine(1), sameLine(2)] }),
      groupWire('2026-12-09:sell', 3, { lines: [sameLine(3), newLine(4, { disabled: 'after-today' })] }),
    ];
    await open(groups, { adapter: stubAdapter() });
    expect(state()).toEqual(['Clear booked rows (3)', false]);
  });

  it('a tick beside a same row reads as Confirm checked, and unticking it leaves the clearing', async () => {
    await open([groupWire('2026-12-08:buy', 3, { lines: [sameLine(1), newLine(2)] })], { adapter: stubAdapter() });
    expect(state()).toEqual(['Confirm checked (1)', false]);
    await click(box('xReviewBox-2026-12-08:buy#L2'));
    expect(state()).toEqual(['Clear booked rows (1)', false]);
  });

  it('with no tick and nothing to clear it is off: a waiting row, a same row greyed for another reason, an assumed IB day', async () => {
    const off = [
      groupWire('2026-12-08:buy', 3, { lines: [newLine(1, { handOnly: 'marked' })] }),
      groupWire('2026-12-08:buy', 3, { lines: [sameLine(1, 'run-closed')] }),
      IB_FLAGGED_DAY,
    ];
    for (const g of off) {
      await open([g], { adapter: stubAdapter() });
      expect(state()).toEqual(['Confirm checked (0)', true]);
      page.unmount();
    }
  });

  it("the adapter's reason keeps it off", async () => {
    await open([groupWire('2026-12-08:buy', 3, { lines: [sameLine(1)] })], { adapter: stubAdapter({ strategy: 'mr', blocks: () => 'Not yet' }) });
    expect(state()).toEqual(['Clear booked rows (1)', true]);
    expect(byId('xReviewBlocked').textContent).toBe('Not yet');
  });
});
