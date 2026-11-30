// IbPendingRows: what a confirm does to an assumed day (the "replaces" line and the orders no row matches), and the note on a
// row that Confirm all as expected leaves. The rows and their columns are in IbPendingRows.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL, IB_PENDING_FUTURE, IB_PENDING_MARKED, IB_PENDING_UNDATED } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const LOC_MAIN = 'Buy · Limit on close (LOC) · 3 · $71.80 · Main buy';
const LOC_AVERAGE = 'Buy · Limit on close (LOC) · 5 · $60.86 · Average-price buy';
const REPLACES = "Confirming a screenshot fill replaces this day's assumption.";
const LEFT = 'Not booked by "Confirm all as expected"; decide it yourself.';
const SETTLES_OPEN =
  "Confirming a fill here settles this day before its close: the day's other orders are then not assumed. A fill matched to the take-profit order does not.";
const ONE_BY_ONE =
  'Each confirm is booked on its own and can send changed orders. To book this day\'s fills together, use "Confirm all as expected".';
const TP = { side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: null, fillPrice: null } as const;

describe('IbPendingRows: a day and its rows', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let list: { json: unknown };

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const mount = async (days: IbAssumedDayDto[], refreshKey = 0, warnDays: { date: string; assumedFills: number | null }[] = []) => {
    await act(async () =>
      root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days, onChanged: () => undefined, refreshKey, warnDays, renderDay })),
    );
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;

  beforeEach(() => {
    list = { json: [] };
    installFetchStub([
      {
        url: '/pending',
        get json() {
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('says that a confirm replaces the assumption of a day with waiting rows, and nowhere else', async () => {
    list.json = [IB_PENDING_BY_LABEL['as-expected'], IB_PENDING_BY_LABEL['no-orders']];
    await mount([IB_DAY_FILLED, IB_DAY_QUIET]);
    expect(text('ibPendingReplaces-2026-12-07')).toBe(REPLACES);
    expect(byId('ibPendingReplaces-2026-12-09')).toBeNull();
    expect(byId('ibPendingDay-2026-12-04')!.textContent).not.toContain(REPLACES);
    // The note comes before the day's rows.
    expect(byId('ibPendingReplaces-2026-12-07')!.compareDocumentPosition(byId('ibPendingRow-41')!) & 4).toBe(4);
  });

  it('says nothing of an assumption on a flagged day: nothing is assumed there', async () => {
    list.json = [{ ...IB_PENDING_BY_LABEL['not-expected'], filledOn: '2026-12-08' }];
    await mount([IB_DAY_NO_CLOSE]);
    expect(byId('ibPendingRow-44')).not.toBeNull();
    expect(byId('ibPendingReplaces-2026-12-08')).toBeNull();
    expect(byId('ibPendingUnmatched-2026-12-08')).toBeNull();
  });

  it('lists no unmatched order on a misfit day, whose rows hold what the close implies but are not counted', async () => {
    expect(IB_DAY_MISFIT.flag).toBe('misfit');
    expect(IB_DAY_MISFIT.rows.some((r) => r.outcome === 'filled')).toBe(true);
    list.json = [{ ...IB_PENDING_BY_LABEL['not-expected'], filledOn: '2026-12-08' }];
    await mount([IB_DAY_MISFIT]);
    expect(byId('ibPendingRow-44')).not.toBeNull();
    expect(container.textContent).not.toContain('Assumed filled, with no screenshot fill');
    expect(byId('ibPendingReplaces-2026-12-08')).toBeNull();
    expect(byId('ibPendingUnmatched-2026-12-08')).toBeNull();
  });

  it('lists the orders assumed filled that no waiting row of the day matches', async () => {
    list.json = [IB_PENDING_BY_LABEL.differs, IB_PENDING_BY_LABEL['not-expected']];
    await mount([IB_DAY_FILLED]);
    expect(text('ibPendingUnmatched-2026-12-07')).toBe(`Assumed filled, with no screenshot fill: ${LOC_MAIN}.`);

    // Both assumed fills have a row: the line is left out, the note stays.
    list.json = [IB_PENDING_BY_LABEL['as-expected'], IB_PENDING_BY_LABEL.differs];
    await mount([IB_DAY_FILLED], 1);
    expect(byId('ibPendingUnmatched-2026-12-07')).toBeNull();
    expect(byId('ibPendingReplaces-2026-12-07')).not.toBeNull();

    // No row names an order: both are listed, comma separated.
    list.json = [IB_PENDING_BY_LABEL['not-expected']];
    await mount([IB_DAY_FILLED], 2);
    expect(text('ibPendingUnmatched-2026-12-07')).toBe(`Assumed filled, with no screenshot fill: ${LOC_MAIN}, ${LOC_AVERAGE}.`);
  });

  it('leaves the unmatched line out of a day with nothing assumed filled', async () => {
    list.json = [{ ...IB_PENDING_BY_LABEL['not-expected'], filledOn: '2026-12-09' }];
    await mount([IB_DAY_QUIET]);
    expect(byId('ibPendingReplaces-2026-12-09')).not.toBeNull();
    expect(byId('ibPendingUnmatched-2026-12-09')).toBeNull();
  });

  it('does not say that a confirm replaces the day when the only waiting row stands in for the take-profit order', async () => {
    const tp = { side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'uncertain', fillPrice: null } as const;
    list.json = [{ ...IB_PENDING_BY_LABEL.differs, id: 70, side: 'sell', shares: 6, order: tp }];
    await mount([IB_DAY_FILLED]);
    expect(byId('ibPendingReplaces-2026-12-07')).toBeNull();
    expect(byId('ibPendingUnmatched-2026-12-07')).toBeNull();
    expect(byId('ibPendingRow-70')).not.toBeNull();
  });

  it('marks, under its actions, each row that Confirm all as expected leaves, and no other', async () => {
    list.json = [
      IB_PENDING_BY_LABEL['as-expected'],
      IB_PENDING_MARKED,
      IB_PENDING_UNDATED,
      IB_PENDING_BY_LABEL['not-expected'],
      IB_PENDING_BY_LABEL.differs,
      IB_PENDING_BY_LABEL['already-booked'],
      IB_PENDING_BY_LABEL['no-orders'],
      IB_PENDING_BY_LABEL['not-checked'],
      IB_PENDING_FUTURE,
    ];
    await mount([IB_DAY_FILLED]);
    expect(byId('ibPendingNotInConfirmAll-41')).toBeNull();
    for (const id of [47, 48, 44, 42, 43, 45, 46, 49]) expect(text(`ibPendingNotInConfirmAll-${id}`)).toBe(LEFT);
    // It sits in the actions cell, after the buttons.
    const note = byId('ibPendingNotInConfirmAll-47')!;
    expect(note.parentElement).toBe(byId('ibPendingConfirm-47')!.closest('td'));
    expect(byId('ibPendingConfirm-47')!.compareDocumentPosition(note) & 4).toBe(4);
  });

  describe('a day that is not an assumed day', () => {
    // The orders of 12-09 are sent and its close is not stored: a typed fill dated that day would settle it before its close.
    const today = { ...IB_PENDING_BY_LABEL['not-checked'], id: 70, filledOn: '2026-12-09' };

    it('says that a confirm settles the day before its close, under a head that is the date alone', async () => {
      list.json = [today];
      await mount([IB_DAY_FILLED], 0, [{ date: '2026-12-09', assumedFills: null }]);
      expect(text('ibPendingSettlesOpen-2026-12-09')).toBe(SETTLES_OPEN);
      expect(byId('ibPendingReplaces-2026-12-09')).toBeNull();
      expect(byId('ibPendingDay-2026-12-09')!.querySelector('h3')!.textContent).toBe('2026-12-09');
      // The line comes before the day's rows.
      expect(byId('ibPendingSettlesOpen-2026-12-09')!.compareDocumentPosition(byId('ibPendingRow-70')!) & 4).toBe(4);
    });

    it('says nothing when every row of the day is matched to the take-profit order: that fill does not settle the day', async () => {
      list.json = [{ ...today, side: 'sell', shares: 6, order: TP }];
      await mount([IB_DAY_FILLED], 0, [{ date: '2026-12-09', assumedFills: null }]);
      expect(byId('ibPendingSettlesOpen-2026-12-09')).toBeNull();
      // One row that is not matched to it is enough.
      list.json = [{ ...today, side: 'sell', shares: 6, order: TP }, { ...today, id: 71 }];
      await mount([IB_DAY_FILLED], 1, [{ date: '2026-12-09', assumedFills: null }]);
      expect(text('ibPendingSettlesOpen-2026-12-09')).toBe(SETTLES_OPEN);
    });

    it('says nothing of a settled day, and the head is the date alone', async () => {
      list.json = [{ ...IB_PENDING_BY_LABEL['no-orders'] }, today];
      await mount([IB_DAY_FILLED], 0, []);
      for (const date of ['2026-12-04', '2026-12-09']) {
        expect(byId(`ibPendingSettlesOpen-${date}`)).toBeNull();
        expect(byId(`ibPendingReplaces-${date}`)).toBeNull();
        expect(byId(`ibPendingDay-${date}`)!.querySelector('h3')!.textContent).toBe(date);
      }
      // A day the fill dialog would not warn of either: it counts no assumed fill.
      await mount([IB_DAY_FILLED], 1, [{ date: '2026-12-09', assumedFills: 0 }]);
      expect(byId('ibPendingSettlesOpen-2026-12-09')).toBeNull();
      expect(byId('ibPendingReplaces-2026-12-09')).toBeNull();
    });

    it('uses the line of an assumed day when the dialog would warn that assumed fills stop counting', async () => {
      list.json = [today];
      await mount([IB_DAY_FILLED], 0, [{ date: '2026-12-09', assumedFills: 2 }]);
      expect(text('ibPendingReplaces-2026-12-09')).toBe(REPLACES);
      expect(byId('ibPendingSettlesOpen-2026-12-09')).toBeNull();
    });
  });

  describe('a day with rows that Confirm all would book', () => {
    const ready = (id: number) => ({ ...IB_PENDING_BY_LABEL['as-expected'], id });

    it('says that each confirm is booked on its own when two or more rows would be booked together', async () => {
      list.json = [ready(80), ready(81)];
      await mount([IB_DAY_FILLED]);
      expect(text('ibPendingOneByOne-2026-12-07')).toBe(ONE_BY_ONE);
      expect(byId('ibPendingOneByOne-2026-12-07')!.compareDocumentPosition(byId('ibPendingRow-80')!) & 4).toBe(4);
    });

    it('says nothing for one such row, for rows Confirm all leaves, or on a flagged day', async () => {
      list.json = [ready(80), IB_PENDING_MARKED, IB_PENDING_UNDATED, IB_PENDING_BY_LABEL.differs];
      await mount([IB_DAY_FILLED]);
      expect(byId('ibPendingOneByOne-2026-12-07')).toBeNull();
      list.json = [{ ...ready(80), filledOn: '2026-12-08' }, { ...ready(81), filledOn: '2026-12-08' }];
      await mount([IB_DAY_NO_CLOSE], 1);
      expect(byId('ibPendingRow-80')).not.toBeNull();
      expect(byId('ibPendingOneByOne-2026-12-08')).toBeNull();
    });
  });
});
