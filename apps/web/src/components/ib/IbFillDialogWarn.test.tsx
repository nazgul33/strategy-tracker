// IbFillDialog: the warnings of the form and the delete step, that a fill settles a day, unsettles one, or may answer another order.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbOrderDto } from '../../api.ib.types';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };

// 2026-12-07 counts two assumed fills, 12-08 one, 12-09 none; the close of 12-10 is not in yet.
const WARN_DAYS = [
  { date: '2026-12-07', assumedFills: 2 },
  { date: '2026-12-08', assumedFills: 1 },
  { date: '2026-12-09', assumedFills: 0 },
  { date: '2026-12-10', assumedFills: null },
];

const SETTLES_TWO = 'Booking this settles 2026-12-07: its 2 assumed fills stop counting. To keep them, use Edit and book on the Pending tab.';
const SETTLES_ONE = 'Booking this settles 2026-12-08: its 1 assumed fill stops counting. To keep it, use Edit and book on the Pending tab.';
const SETTLES_OPEN =
  "Booking this settles 2026-12-10: nothing will be assumed for that day's other orders once its close is in. To book them together, use Edit and book on the Pending tab once the day has ended.";
const UNSETTLES = '2026-12-08 is settled only by this fill. Without it the day goes back on assumed fills: its orders are assumed from its close.';
const DAY_QUARTER_FILLED = {
  ...IB_DAY_FILLED,
  rows: IB_DAY_FILLED.rows.map((r) => (r.kind === 'quarter' ? { ...r, outcome: 'filled' as const, fillPrice: '600000' } : r)),
};
const ORDERS: IbOrderDto[] = [
  { side: 'sell', type: 'loc', kind: 'quarter', price: '331000', shares: 25, remarks: [] },
  { side: 'sell', type: 'limit', kind: 'take-profit', price: '362000', shares: 75, remarks: [] },
];

describe('IbFillDialog settle warning', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-07', takeProfitType: 'loc', warnDays: WARN_DAYS, onClose: () => {}, onSaved: () => {}, ...props })),
    );
    await h.flush();
  };
  const warning = () => document.querySelector('[data-testid="ibFillSettleWarning"]');

  beforeEach(() => {
    calls = installFetchStub([post, put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const remount = async (props: Record<string, unknown>) => {
    act(() => root.unmount());
    root = createRoot(container);
    await mount(props);
  };

  it('warns that the fill settles a day with assumed fills, above the buttons, and does not stop the booking', async () => {
    await mount();
    expect(warning()!.textContent).toBe(SETTLES_TWO);
    const save = document.querySelector('[role="dialog"] button[type="submit"]')!;
    expect(warning()!.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning()!.compareDocumentPosition(document.querySelector('[data-testid="ibFillKindSelect"]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '71.80', filledOn: '2026-12-07' });
  });

  it('follows the chosen date and order: each kind of day, any other date, and no warning for a take-profit fill', async () => {
    await mount();
    await h.type('ibFillDateInput', '2026-12-08');
    expect(warning()!.textContent).toBe(SETTLES_ONE);
    await h.type('ibFillDateInput', '2026-12-10');
    expect(warning()!.textContent).toBe(SETTLES_OPEN);
    await h.type('ibFillDateInput', '2026-12-09');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-04');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-07');
    expect(warning()!.textContent).toBe(SETTLES_TWO);

    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-10');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()!.textContent).toBe(SETTLES_OPEN);
    await h.choose('ibFillKindSelect', '');
    expect(warning()!.textContent).toBe(SETTLES_OPEN);
  });

  it('warns on an edit only once the date moves to another day or a take-profit fill turns into another kind, never on the delete step', async () => {
    // The fill is dated 2026-12-08 and tied to the main buy; the list still names its day (it was read before the fill was booked).
    await mount({ fill: IB_FILLS[0] });
    expect(h.value('ibFillDateInput')).toBe('2026-12-08');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-07');
    expect(warning()!.textContent).toBe(SETTLES_TWO);
    await h.type('ibFillDateInput', '2026-12-08');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-07');
    await h.clickId('ibFillDeleteBtn');
    expect(warning()).toBeNull();

    await remount({ fill: { ...IB_FILLS[0]!, orderKind: 'take-profit' } });
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'main');
    expect(warning()!.textContent).toBe(SETTLES_ONE);
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
  });

  it('shows the take-profit warning beside the settle warning, in the same box', async () => {
    await mount({ assumedDays: [DAY_QUARTER_FILLED] });
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '2');
    await h.choose('ibFillKindSelect', 'take-profit');
    const lines = [...warning()!.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('but the Sell · Limit on close (LOC) · 2 · $71.81 · Quarter sell is, for the same 2 shares.');
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()!.textContent).toContain('Booking this settles 2026-12-07');
    expect(warning()!.textContent).not.toContain('take-profit order is not assumed filled');
    expect(document.querySelectorAll('[data-testid="ibFillSettleWarning"]')).toHaveLength(1);
  });

  it('warns for a take-profit sell typed with the shares of a quarter sell of the order day, and not for another kind or without orderDays', async () => {
    const orderDay = { fillDate: '2026-12-09', warnDays: undefined, orderDays: [{ date: '2026-12-09', orders: ORDERS }] };
    await mount(orderDay);
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '25');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()!.textContent).toStartWith('On 2026-12-09 the Sell · Limit on close (LOC) · 25 · $33.10 · Quarter sell was sent for the same 25 shares');
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()).toBeNull();

    await remount({ ...orderDay, orderDays: undefined });
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '25');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
  });

  it('shows the settle warning and the unsettle warning together, one line each, when an edit moves the only fill to a day that settles', async () => {
    await mount({ fill: IB_FILLS[0], settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
    await h.type('ibFillDateInput', '2026-12-07');
    const lines = [...warning()!.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual([expect.stringContaining('Booking this settles 2026-12-07'), UNSETTLES]);
  });

  it('warns when an edit moves the only fill that settles its day, and not for an edit that keeps it', async () => {
    await mount({ fill: IB_FILLS[0], warnDays: undefined, settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-09');
    expect(warning()!.textContent).toContain(UNSETTLES);
    await h.type('ibFillDateInput', '2026-12-08');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()!.textContent).toContain(UNSETTLES);
    // A new fill takes nothing away.
    await remount({ warnDays: undefined, settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
    expect(warning()).toBeNull();
  });

  it('shows the delete step the unsettle warning under the delete warning', async () => {
    await mount({ fill: IB_FILLS[0], startOnDelete: true, settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
    const text = document.querySelector('[role="dialog"]')!.textContent!;
    expect(text.indexOf('Delete this fill (3 shares)?')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(UNSETTLES)).toBeGreaterThan(text.indexOf('Delete this fill (3 shares)?'));
    await mount({ fill: IB_FILLS[0], startOnDelete: true, settledByFills: [{ date: '2026-12-08', fillIds: [12, 14] }] });
    expect(document.querySelector('[data-testid="ibFillUnsettles"]')).toBeNull();
  });
});
