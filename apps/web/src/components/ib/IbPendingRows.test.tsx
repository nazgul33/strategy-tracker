// IbPendingRows: the waiting screenshot fills of an IB run, grouped by day, with their labels, notes and what a confirm replaces.
// The actions live in IbPendingRowsActions.test.tsx and Confirm all in IbPendingConfirmAll.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbAssumedDayDto } from '../../api.ib.types';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { IB_PENDING, IB_PENDING_BY_LABEL, IB_PENDING_FUTURE, IB_PENDING_MARKED, IB_PENDING_UNDATED } from '../../testing/ibPending';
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
const TAKE_PROFIT = 'Sell · Limit order · 6 · $73.04 · Take profit';

describe('IbPendingRows', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let list: { status: number; json: unknown };
  let gets = 0;

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) =>
    d('section', { 'data-testid': `day-${day.date}` }, d('h3', null, day.date), d('p', { 'data-testid': `orders-${day.date}` }, 'orders table'), rows);

  const mount = async (days: IbAssumedDayDto[], refreshKey = 0) => {
    await act(async () =>
      root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days, onChanged: () => undefined, refreshKey, renderDay })),
    );
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const rowIds = (scope: Element) =>
    [...scope.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-testid')?.replace('ibPendingRow-', ''));
  const sectionIds = () => [...container.querySelectorAll('[data-testid^="ibPendingDay-"]')].map((e) => e.getAttribute('data-testid'));
  const cells = (id: number) => [...byId(`ibPendingRow-${id}`)!.querySelectorAll('td')].map((td) => td.textContent ?? '');
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;

  beforeEach(() => {
    list = { status: 200, json: IB_PENDING };
    gets = 0;
    installFetchStub([
      {
        url: '/pending',
        get status() {
          return list.status;
        },
        get json() {
          gets += 1;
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

  it('groups the rows by day: under an assumed day\'s orders, and in a section of their own otherwise, oldest first', async () => {
    await mount([IB_DAY_FILLED]);
    const day = byId('day-2026-12-07')!;
    expect(day.querySelector('[data-testid="orders-2026-12-07"]')).not.toBeNull();
    expect(rowIds(day)).toEqual(['41', '42', '43', '44', '47', '48']);
    // The rows come after the day's own orders.
    expect(day.querySelector('[data-testid="orders-2026-12-07"]')!.compareDocumentPosition(day.querySelector('table')!) & 4).toBe(4);
    expect(sectionIds()).toEqual(['ibPendingDay-2026-12-04', 'ibPendingDay-2026-12-05', 'ibPendingDay-2026-12-09']);
    expect(container.querySelector('[data-testid="ibPendingDay-2026-12-04"] h3')!.textContent).toBe('2026-12-04 · not on assumed fills');
    expect(rowIds(byId('ibPendingDay-2026-12-04')!)).toEqual(['45']);
    expect(rowIds(byId('ibPendingDay-2026-12-05')!)).toEqual(['46']);
    expect(rowIds(byId('ibPendingDay-2026-12-09')!)).toEqual(['49']);
    // The sections of days that are not assumed come after the assumed days.
    expect(day.compareDocumentPosition(byId('ibPendingDay-2026-12-04')!) & 4).toBe(4);
    expect(container.textContent).toContain('Screenshot fills');
    // One read for the whole panel, whatever the number of days.
    expect(gets).toBe(1);
  });

  it('gives a listed day with no waiting rows only its own drawing', async () => {
    list.json = IB_PENDING.filter((r) => r.filledOn !== '2026-12-09');
    await mount([IB_DAY_FILLED, IB_DAY_QUIET]);
    expect(byId('day-2026-12-09')!.querySelector('table')).toBeNull();
    expect(byId('day-2026-12-09')!.textContent).toBe('2026-12-09orders table');
  });

  it('words each of the six labels, the five that need it with their hint, as text and as the badge\'s description', async () => {
    await mount([IB_DAY_FILLED]);
    const labels: Record<string, [string, string | null]> = {
      'as-expected': ['as expected', null],
      differs: ['differs', 'An order of that day matches, but its shares differ or it was not assumed filled.'],
      'already-booked': [
        'already booked',
        'A fill is already booked for the order this matches. Reject it, or confirm it only if the order really filled twice.',
      ],
      'not-expected': ['not expected', "No order of that day matches. On a shared account this is most likely another strategy's fill."],
      'no-orders': ['no orders that day', 'No orders were sent for that day, or they cannot be read.'],
      'not-checked': ['not checked yet', "That day's close is not stored yet."],
    };
    for (const [label, row] of Object.entries(IB_PENDING_BY_LABEL)) {
      const [name, hint] = labels[label]!;
      expect(text(`ibPendingLabel-${row.id}`)).toBe(name);
      const badge = byId(`ibPendingLabel-${row.id}`)!;
      if (hint === null) {
        expect(byId(`ibPendingLabelHint-${row.id}`)).toBeNull();
        expect(badge.getAttribute('aria-describedby')).toBeNull();
      } else {
        expect(text(`ibPendingLabelHint-${row.id}`)).toBe(hint);
        expect(badge.getAttribute('aria-describedby')).toBe(byId(`ibPendingLabelHint-${row.id}`)!.id);
        expect(byId(`ibPendingLabelHint-${row.id}`)!.id).not.toBe('');
      }
    }
  });

  it('shows the order a row matches and what was assumed for it, and nothing for a row with no order', async () => {
    await mount([IB_DAY_FILLED]);
    expect(text('ibPendingOrder-41')).toBe(`order: ${LOC_MAIN}`);
    expect(text('ibPendingAssumed-41')).toBe('assumed: filled 3 @ $60.00');
    expect(text('ibPendingOrder-42')).toBe(`order: ${LOC_AVERAGE}`);
    expect(text('ibPendingAssumed-42')).toBe('assumed: filled 5 @ $60.00');
    expect(text('ibPendingOrder-43')).toBe('order: Buy · Limit on close (LOC) · 1 · $55.55 · Ladder buy');
    for (const id of [44, 45, 46, 49]) {
      expect(byId(`ibPendingOrder-${id}`)).toBeNull();
      expect(byId(`ibPendingAssumed-${id}`)).toBeNull();
    }
  });

  it('words every outcome, a market-on-close order and an uncertain one on a day with and without a stored high', async () => {
    const moc = { side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 4, outcome: 'filled', fillPrice: '550000' } as const;
    const tp = { side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'uncertain', fillPrice: null } as const;
    const rows: IbPendingDto[] = [
      { ...IB_PENDING_BY_LABEL.differs, id: 61, filledOn: '2026-12-07', order: moc },
      { ...IB_PENDING_BY_LABEL.differs, id: 62, filledOn: '2026-12-07', order: tp },
      { ...IB_PENDING_BY_LABEL.differs, id: 63, filledOn: '2026-12-09', order: tp },
      { ...IB_PENDING_BY_LABEL.differs, id: 64, filledOn: '2026-12-10', order: { ...tp, outcome: 'not-placed' } },
      { ...IB_PENDING_BY_LABEL.differs, id: 65, filledOn: '2026-12-10', order: { ...tp, outcome: 'not-filled' } },
    ];
    list.json = rows;
    await mount([IB_DAY_FILLED, IB_DAY_QUIET]);
    expect(text('ibPendingOrder-61')).toBe('order: Sell · Market on close (MOC) · 4 · market on close · Reverse sell');
    expect(text('ibPendingAssumed-61')).toBe('assumed: filled 4 @ $55.00');
    expect(text('ibPendingOrder-62')).toBe(`order: ${TAKE_PROFIT}`);
    expect(text('ibPendingAssumed-62')).toBe('assumed: uncertain (not reached in the regular session)');
    expect(text('ibPendingAssumed-63')).toBe('assumed: uncertain (the close did not reach it)');
    expect(text('ibPendingAssumed-64')).toBe('assumed: not placed (outside the acceptance range)');
    expect(text('ibPendingAssumed-65')).toBe('assumed: not filled');
  });

  it('has a column for every figure of the fill, the order price right after the price, and shows the screenshot', async () => {
    await mount([IB_DAY_FILLED]);
    const heads = [...byId('ibPendingDay-2026-12-04')!.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Side', 'Shares', 'Price', 'Order price', 'Fee', 'Screenshot', 'Against the orders', 'Note', 'Actions']);
    expect(cells(41).slice(0, 6)).toEqual(['Buy', '3', '$60.00', '$71.80', 'auto', '']);
    expect(cells(44).slice(0, 5)).toEqual(['Sell', '2', '$64.00', '', 'auto']);
    expect(cells(48)[4]).toBe('$0.09');
    expect(byId('ibPendingRow-41')!.querySelector('img')!.getAttribute('src')).toBe('/api/captures/9/image');
  });

  it('shows a dash for a row whose screenshot is gone', async () => {
    list.json = [{ ...IB_PENDING_BY_LABEL.differs, hasImage: false }];
    await mount([IB_DAY_FILLED]);
    expect(cells(42)[5]).toBe('—');
  });

  it('marks a row with no read date, a row dated after today and a possible duplicate with the other price', async () => {
    await mount([IB_DAY_FILLED]);
    expect(text(`ibPendingNoDate-${IB_PENDING_UNDATED.id}`)).toBe('date not in the screenshot');
    expect(text(`ibPendingFuture-${IB_PENDING_FUTURE.id}`)).toBe('dated after today');
    expect(text(`ibPendingDup-${IB_PENDING_MARKED.id}`)).toBe('possible duplicate of a fill at $60.00 (booked, waiting or rejected)');
    expect(byId('ibPendingNoDate-41')).toBeNull();
    expect(byId('ibPendingFuture-41')).toBeNull();
    expect(byId('ibPendingDup-41')).toBeNull();
    expect(byId('ibPendingDup-49')).toBeNull();
  });

  it('shows a possible duplicate the same way when its price is not a whole cent', async () => {
    list.json = [{ ...IB_PENDING_MARKED, dupPrice: '599912' }];
    await mount([IB_DAY_FILLED]);
    expect(text(`ibPendingDup-${IB_PENDING_MARKED.id}`)).toBe('possible duplicate of a fill at $59.9912 (booked, waiting or rejected)');
  });

  it('disables Confirm for a row dated after today and says what to do; Edit and Reject stay', async () => {
    await mount([IB_DAY_FILLED]);
    expect(btn('ibPendingConfirm-49').disabled).toBe(true);
    expect(text('ibPendingFutureHint-49')).toBe('Edit the date to confirm: it is after today (New York time).');
    expect(btn('ibPendingEdit-49').disabled).toBe(false);
    expect(btn('ibPendingReject-49').disabled).toBe(false);
    for (const id of [41, 42, 44, 47, 48]) {
      expect(btn(`ibPendingConfirm-${id}`).disabled).toBe(false);
      expect(byId(`ibPendingFutureHint-${id}`)).toBeNull();
    }
  });

  it('says that a confirm replaces the assumption of a day with waiting rows, flagged or not, and nowhere else', async () => {
    const note = "Confirming a screenshot fill replaces this day's assumption.";
    list.json = [IB_PENDING_BY_LABEL['as-expected'], { ...IB_PENDING_BY_LABEL['not-expected'], filledOn: '2026-12-08' }, IB_PENDING_BY_LABEL['no-orders']];
    await mount([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    expect(text('ibPendingReplaces-2026-12-07')).toBe(note);
    expect(text('ibPendingReplaces-2026-12-08')).toBe(note);
    expect(byId('ibPendingReplaces-2026-12-09')).toBeNull();
    expect(byId('ibPendingDay-2026-12-04')!.textContent).not.toContain(note);
    // The note comes before the day's rows.
    expect(byId('ibPendingReplaces-2026-12-07')!.compareDocumentPosition(byId('ibPendingRow-41')!) & 4).toBe(4);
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

  it('renders nothing at all when no row waits and no day is given', async () => {
    list.json = [];
    await mount([]);
    expect(container.innerHTML).toBe('');
  });

  it('renders only the days when no row waits: no heading, no Confirm all', async () => {
    list.json = [];
    await mount([IB_DAY_FILLED]);
    expect(container.textContent).toBe('2026-12-07orders table');
    expect(byId('ibPendingConfirmAll')).toBeNull();
  });

  it('says so, with Retry, when the list cannot be read, and shows the rows after a retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount([IB_DAY_FILLED]);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    expect(byId('day-2026-12-07')).not.toBeNull();
    list.status = 200;
    list.json = IB_PENDING;
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(IB_PENDING.length);
  });

  it('reads the list again when the refresh key changes, and only then', async () => {
    await mount([IB_DAY_FILLED], 0);
    expect(gets).toBe(1);
    await mount([IB_DAY_FILLED], 0);
    expect(gets).toBe(1);
    list.json = [IB_PENDING_BY_LABEL.differs];
    await mount([IB_DAY_FILLED], 1);
    expect(gets).toBe(2);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
