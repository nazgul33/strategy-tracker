// IbAssumedDialog: every order of the day is listed with its mark and a tick; the likely ones start ticked with their line.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbAssumedRowDto } from '../../api.ib.types';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbAssumedDialog } = await import('./IbAssumedDialog');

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

const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], resent: false } as unknown };

const row = (over: Partial<IbAssumedRowDto>): IbAssumedRowDto => ({
  side: 'buy', type: 'loc', kind: 'main', price: null, shares: 1, remarks: [], outcome: 'not-filled', fillPrice: null, feeCents: null, place: null, seen: null, ...over,
});
const MAIN = row({ price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000', feeCents: 13 });
const AVERAGE = row({ kind: 'average', price: '608600', shares: 5 });
const MOC = row({ side: 'sell', type: 'moc', kind: 'reverse-sell', shares: 4, outcome: 'filled' });
const TAKE_PROFIT = row({ side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'uncertain', highReached: true });
const QUARTER = row({ side: 'sell', type: 'limit', kind: 'quarter', price: '718100', shares: 2, outcome: 'booked' });
const BOOK = [MAIN, AVERAGE, MOC, TAKE_PROFIT, QUARTER];
const DAY: IbAssumedDayDto = { ...IB_DAY_FILLED, rows: BOOK, book: BOOK };
// The finished day whose close is not stored yet.
const PENDING: IbAssumedDayDto = { ...DAY, date: '2026-12-09', close: null, high: null };

describe('IbAssumedDialog orders', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (day: IbAssumedDayDto = DAY, closePending = false, takeProfitType: 'normal' | 'loc' = 'loc') => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbAssumedDialog, { runId: 5, day, closePending, costPpm: 700, takeProfitType, onClose: () => {}, onSaved: () => {} })),
    );
    await h.flush();
  };
  const select = (id: string) => elementByTestId(id) as HTMLSelectElement;
  const line = (i: number) => [
    select(`ibAssumedSide-${i}`).value,
    h.value(`ibAssumedShares-${i}`),
    h.value(`ibAssumedPrice-${i}`),
    h.value(`ibAssumedFee-${i}`),
    select(`ibAssumedKind-${i}`).value,
  ];
  const lineKinds = () => [...document.querySelectorAll('[data-testid^="ibAssumedKind-"]')].map((el) => (el as HTMLSelectElement).value);
  const tick = (i: number) => inputByTestId(`ibAssumedTick-${i}`);
  const ticks = () => BOOK.map((_, i) => document.querySelector(`[data-testid="ibAssumedTick-${i}"]`)).map((el) => (el as HTMLInputElement | null)?.checked ?? null);
  const marks = () => BOOK.map((_, i) => elementByTestId(`ibAssumedMark-${i}`).textContent);
  const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;
  const fills = () => (calls[0]!.body as { fills: Record<string, unknown>[] }).fills;

  beforeEach(() => {
    calls = installFetchStub([put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists every order under its heading with its mark', async () => {
    await mount();
    expect(elementByTestId('ibAssumedOrdersHead').textContent).toBe('Orders sent that day');
    expect(document.querySelectorAll('[data-testid^="ibAssumedOrder-"]')).toHaveLength(BOOK.length);
    expect(marks()).toEqual([
      'Likely filled',
      'Unlikely to have filled',
      'Likely filled',
      "Not known: the day's high reached it, but not while this order was live",
      'booked by you',
    ]);
    expect([...elementByTestId('ibAssumedOrder-3').querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'Sell', 'Limit order', '6', '$73.04', 'Take profit', "Not known: the day's high reached it, but not while this order was live", 'It filled',
    ]);
  });

  it('starts the likely orders ticked with their line, the others unticked, and gives a booked order no tick', async () => {
    await mount();
    expect(ticks()).toEqual([true, false, true, false, null]);
    expect(lineKinds()).toEqual(['main', 'reverse-sell']);
    expect(line(0)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);
    expect(dialogText()).toContain('These are the orders sent that day, each marked with what the stored prices say.');
  });

  it('gives a likely market-on-close order with no fill price a line with an empty price and fee', async () => {
    await mount();
    expect(line(1)).toEqual(['sell', '4', '', '', 'reverse-sell']);
  });

  it('a tick on an unlikely or an unknown order adds a line at its price and the fee of the rate, and unticking takes it away', async () => {
    await mount();
    await act(async () => tick(1).click());
    expect(tick(1).checked).toBe(true);
    // A close order stands among the close lines at its place in the order sent.
    expect(lineKinds()).toEqual(['main', 'average', 'reverse-sell']);
    expect(line(1)).toEqual(['buy', '5', '60.8600', '0.21', 'average']);

    await act(async () => tick(3).click());
    expect(lineKinds()).toEqual(['take-profit', 'main', 'average', 'reverse-sell']);
    expect(line(0)).toEqual(['sell', '6', '73.0400', '0.31', 'take-profit']);

    await act(async () => tick(1).click());
    await act(async () => tick(3).click());
    expect(ticks()).toEqual([true, false, true, false, null]);
    expect(lineKinds()).toEqual(['main', 'reverse-sell']);
  });

  it('a tick on a market-on-close order adds a line with an empty price, and removing a line unticks its order', async () => {
    await mount();
    await act(async () => tick(2).click());
    expect(lineKinds()).toEqual(['main']);
    await act(async () => tick(2).click());
    expect(lineKinds()).toEqual(['main', 'reverse-sell']);
    expect(line(1)).toEqual(['sell', '4', '', '', 'reverse-sell']);

    await h.clickId('ibAssumedRemove-0');
    expect(tick(0).checked).toBe(false);
    expect(ticks()).toEqual([false, false, true, false, null]);
  });

  it('puts a ticked close order among the close lines at its place in the order sent, whichever is ticked first', async () => {
    await mount();
    await act(async () => tick(0).click());
    await act(async () => tick(2).click());
    expect(lineKinds()).toEqual([]);
    await act(async () => tick(2).click());
    await act(async () => tick(0).click());
    expect(lineKinds()).toEqual(['main', 'reverse-sell']);

    await act(async () => tick(1).click());
    expect(lineKinds()).toEqual(['main', 'average', 'reverse-sell']);

    await act(async () => tick(0).click());
    await act(async () => tick(1).click());
    await act(async () => tick(1).click());
    await act(async () => tick(0).click());
    expect(lineKinds()).toEqual(['main', 'average', 'reverse-sell']);
  });

  it('keeps a ticked limit order before the close lines and a line added by hand after them', async () => {
    await mount();
    await h.click('Add a fill');
    await act(async () => tick(1).click());
    await act(async () => tick(3).click());
    expect(lineKinds()).toEqual(['take-profit', 'main', 'average', 'reverse-sell', '']);
  });

  it('ticking a likely order again restores its line at the fill price, the assumed fee and the after-close box', async () => {
    const filledTp = row({
      side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'filled', fillPrice: '731000', feeCents: 31,
      place: 'after-close', seen: { by: 'candle', at: '2026-12-08T22:30:00.000Z', session: 'post' },
    });
    const book = [MAIN, filledTp];
    await mount({ ...DAY, rows: book, book }, false, 'normal');
    expect(line(0)).toEqual(['sell', '6', '73.1000', '0.31', 'take-profit']);
    const box = () => inputByTestId('ibAssumedAfterClose-0');
    expect(box().checked).toBe(true);

    await act(async () => tick(1).click());
    await act(async () => tick(1).click());
    expect(line(0)).toEqual(['sell', '6', '73.1000', '0.31', 'take-profit']);
    expect(box().checked).toBe(true);

    await act(async () => tick(0).click());
    await act(async () => tick(0).click());
    expect(line(1)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);
    expect(line(1)).not.toEqual(['buy', '3', '71.8000', '0.15', 'main']);
  });

  it('a market-on-close line left with no price does not book: the price error shows and nothing is sent', async () => {
    await mount();
    await h.submitForm();
    expect(h.errorText()).toBe('Enter a price like 226.81.');
    expect(calls).toHaveLength(0);

    await h.type('ibAssumedPrice-1', '55.00');
    await h.submitForm();
    expect(fills()).toEqual([
      { side: 'buy', shares: 3, price: '60.0000', fee: '0.13', orderKind: 'main' },
      { side: 'sell', shares: 4, price: '55.00', fee: '0.15', orderKind: 'reverse-sell' },
    ]);
  });

  it('on the day whose close is not stored yet, words every unknown order so and the hint says what the app can tell', async () => {
    await mount(PENDING, true);
    expect(dialogText()).toContain(
      'The close of 2026-12-09 is not stored yet, so the app can tell only whether the take-profit price was reached. Tick the orders that filled and type their prices as your broker shows them, then book. The day is then settled: its close changes nothing.',
    );
    expect(dialogText()).not.toContain('These are the orders sent that day');
    expect(marks()[1]).toBe('Unlikely to have filled');
    const pendingBook = [row({ outcome: 'uncertain', price: '600000', shares: 3 }), TAKE_PROFIT];
    await mount({ ...PENDING, book: pendingBook, rows: pendingBook }, true);
    expect(document.querySelectorAll('[data-testid^="ibAssumedOrder-"]')).toHaveLength(2);
    expect(elementByTestId('ibAssumedMark-0').textContent).toBe('Not known: the close is not stored yet');
    expect(elementByTestId('ibAssumedMark-1').textContent).toContain("the day's high reached it");
  });

  it('lists the rows of a day with no book, as the log of a day written before it has them', async () => {
    const { book: _book, ...older } = DAY;
    await mount(older);
    expect(document.querySelectorAll('[data-testid^="ibAssumedOrder-"]')).toHaveLength(BOOK.length);
    expect(ticks()).toEqual([true, false, true, false, null]);
  });
});
