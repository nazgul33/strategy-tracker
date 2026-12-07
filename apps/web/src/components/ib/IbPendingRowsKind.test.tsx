// IbPendingRows: the kind a row books as, the not-placed badge, the notes under a row Confirm all leaves, and the summary's words for a
// held row and for the days settled by hand. The other columns are in IbPendingRows.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { IbConfirmAllResult } from '../../api.ib.pending.types';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { CONFIRM_ALL_QUIET, IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');
const { IbConfirmAllSummary } = await import('./IbConfirmAllSummary');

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

const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const NO_ORDER = IB_PENDING_BY_LABEL['no-orders'];

describe('IbPendingRows: the kind a row books as and the notes under it', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let list: { json: unknown };

  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => d('section', { 'data-testid': `day-${day.date}` }, rows);
  const mount = async (rows: unknown[], warnDays: { date: string; assumedFills: number | null }[] = [], days: IbAssumedDayDto[] = []) => {
    list.json = rows;
    await act(async () => root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days, onChanged: () => undefined, warnDays, renderDay })));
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

  it('says "books as: Quarter sell" with a saved kind, over the matched order\'s', async () => {
    await mount([{ ...MAIN, orderKind: 'quarter', bookKind: 'quarter' }]);
    expect(text('ibPendingBooks-41')).toBe('books as: Quarter sell');
  });

  it('says "books as" the matched order\'s kind when none is saved', async () => {
    await mount([MAIN]);
    expect(text('ibPendingBooks-41')).toBe('books as: Main buy');
  });

  it('says "books with no order kind" for a row with none, in the quiet tone', async () => {
    await mount([NO_ORDER]);
    expect(text('ibPendingBooks-45')).toBe('books with no order kind');
    expect(byId('ibPendingBooks-45')!.className).toContain('text-muted-foreground');
  });

  it('says it settles the day, in the warning tone, on a day a typed fill would settle', async () => {
    await mount([NO_ORDER], [{ date: '2026-12-04', assumedFills: 2 }]);
    expect(text('ibPendingBooks-45')).toBe(
      'books with no order kind, which settles 2026-12-04: its other assumed fills stop counting. Set the order with Edit to keep them.',
    );
    expect(byId('ibPendingBooks-45')!.className).toContain('text-warning');
  });

  it('does not say it for a row that books an order kind', async () => {
    await mount([{ ...NO_ORDER, orderKind: 'ladder', bookKind: 'ladder' }], [{ date: '2026-12-04', assumedFills: 2 }]);
    expect(text('ibPendingBooks-45')).toBe('books as: Ladder buy');
  });

  it('shows the badge for a row whose matched order was not placed, and for no other', async () => {
    const notPlaced = { ...IB_PENDING_BY_LABEL.differs, order: { ...IB_PENDING_BY_LABEL.differs.order!, outcome: 'not-placed' as const } };
    await mount([notPlaced, MAIN]);
    expect(text('ibPendingNotPlaced-42')).toBe('this order was not placed (outside the acceptance range): check that the fill is for it');
    expect(byId('ibPendingNotPlaced-41')).toBeNull();
  });

  it('says under a row of a day settled by hand why Confirm all leaves it', async () => {
    await mount([{ ...MAIN, settledByHand: true }]);
    expect(text('ibPendingSettledByHand-41')).toBe(
      'Not booked by "Confirm all as expected": you settled this day with "Edit and book". Confirm it yourself if it is a fill you left out.',
    );
    expect(byId('ibPendingNotInConfirmAll-41')).toBeNull();
  });

  it('says under a row whose kind was changed why Confirm all leaves it, and nothing for a kind equal to the order\'s', async () => {
    await mount([{ ...MAIN, orderKind: 'quarter', bookKind: 'quarter' }, { ...IB_PENDING_BY_LABEL.differs, orderKind: 'average', bookKind: 'average' }]);
    expect(text('ibPendingNotInConfirmAllKind-41')).toBe('Not booked by "Confirm all as expected": its order was changed from the matched one.');
    expect(byId('ibPendingNotInConfirmAllKind-42')).toBeNull();
    expect(text('ibPendingNotInConfirmAll-42')).toBe('Not booked by "Confirm all as expected"; decide it yourself.');
  });

  it('says nothing under a row whose saved kind is its matched order\'s', async () => {
    await mount([{ ...MAIN, orderKind: 'main', bookKind: 'main' }]);
    expect(byId('ibPendingNotInConfirmAllKind-41')).toBeNull();
    expect(byId('ibPendingNotInConfirmAll-41')).toBeNull();
  });

  it('does not count a row Confirm all leaves toward "each confirm is booked on its own"', async () => {
    const rows = [MAIN, { ...MAIN, id: 52, settledByHand: true }, { ...MAIN, id: 53, orderKind: 'quarter', bookKind: 'quarter' }];
    await mount(rows, [], [IB_DAY_FILLED]);
    expect(byId('ibPendingOneByOne-2026-12-07')).toBeNull();
  });
});

describe('IbConfirmAllSummary: a held row and the days settled by hand', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const RESULT: IbConfirmAllResult = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, ...CONFIRM_ALL_QUIET, resent: false, delivered: false };
  const lines = () => [...container.querySelectorAll('[data-testid="ibConfirmAllSummary"] p, [data-testid="ibConfirmAllSummary"] li')].map((e) => e.textContent);
  const show = async (result: IbConfirmAllResult) => {
    await act(async () => root.render(d(IbConfirmAllSummary, { result, rows: [MAIN, IB_PENDING_BY_LABEL.differs] })));
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('words a row with `by` with the row that held it, and a named row as before', async () => {
    await show({
      ...RESULT,
      refused: [
        { id: 42, error: 'ib-settle-first' },
        { id: 41, error: 'ib-confirm-day-held', by: 42 },
      ],
    });
    expect(lines()).toEqual([
      'Booked: 0.',
      'Not booked:',
      `Buy 4 @ $60.00 on 2026-12-07: ${'An earlier day is still running on assumed fills, and this change depends on it or does not fit it. Settle the assumed days on the Pending tab first, oldest first.'}`,
      'Buy 3 @ $60.00 on 2026-12-07: not booked, because Buy 4 @ $60.00 on 2026-12-07 of the same day was refused (a day is booked whole).',
    ]);
  });

  it('adds the count of rows left because their day was settled by hand, only above zero', async () => {
    await show({ ...RESULT, skippedSettledByHand: 2 });
    expect(lines()).toEqual(['Booked: 0.', 'Left because their day was settled with "Edit and book": 2.']);
    await show(RESULT);
    expect(lines()).toEqual(['Booked: 0.']);
  });
});
