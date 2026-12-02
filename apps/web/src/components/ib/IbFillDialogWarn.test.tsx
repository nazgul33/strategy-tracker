// IbFillDialog: the warning that booking a typed fill settles a day whose fills are assumed.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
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
  "Booking this settles 2026-12-10: nothing will be assumed for that day's other orders once its close is in. To book them together, wait for the close and use Edit and book on the Pending tab.";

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

  it('warns that the fill settles a day with assumed fills, above the buttons', async () => {
    await mount();
    expect(warning()!.textContent).toBe(SETTLES_TWO);
    const save = document.querySelector('[role="dialog"] button[type="submit"]')!;
    expect(warning()!.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning()!.compareDocumentPosition(document.querySelector('[data-testid="ibFillKindSelect"]')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('follows the chosen date: one assumed fill, a close that is not in, a day with nothing assumed, any other date', async () => {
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
  });

  it('follows the chosen order: no warning for a take-profit fill, with a count or with a close that is not in', async () => {
    await mount();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
    await h.type('ibFillDateInput', '2026-12-10');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()!.textContent).toBe(SETTLES_OPEN);
    await h.choose('ibFillKindSelect', '');
    expect(warning()!.textContent).toBe(SETTLES_OPEN);
  });

  it('shows no warning without the days, or for a default date that is not one of them', async () => {
    await mount({ warnDays: undefined });
    expect(warning()).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await mount({ fillDate: '2026-12-04' });
    expect(warning()).toBeNull();
  });

  it('does not stop the booking: the fill is sent as typed', async () => {
    await mount();
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    expect(warning()).not.toBeNull();
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '71.80', filledOn: '2026-12-07' });
  });

  it('shows no warning when editing a fill that already settles its day, and warns once the date moves to another day', async () => {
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
  });

  it('warns when an edit turns a take-profit fill into another kind', async () => {
    await mount({ fill: { ...IB_FILLS[0]!, orderKind: 'take-profit' } });
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'main');
    expect(warning()!.textContent).toBe(SETTLES_ONE);
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
  });

  it('shows no warning on the delete step, even with a date typed that would warn', async () => {
    await mount({ fill: IB_FILLS[0] });
    await h.type('ibFillDateInput', '2026-12-07');
    expect(warning()).not.toBeNull();
    await h.clickId('ibFillDeleteBtn');
    expect(warning()).toBeNull();
  });
});
