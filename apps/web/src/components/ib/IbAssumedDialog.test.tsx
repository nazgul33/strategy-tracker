// IbAssumedDialog: the lines it opens with and how they are edited, added, ticked and removed. Booking is in IbAssumedDialogBook.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbAssumedRowDto } from '../../api.ib.types';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { lookup } from '../../i18n/catalog';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_QUIET, IB_ROW_UNCERTAIN } from '../../testing/ibAssumed';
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

const MAIN = { side: 'buy', shares: 3, price: '60.0000', fee: '0.13', orderKind: 'main' };
const AVERAGE = { side: 'buy', shares: 5, price: '60.0000', fee: '0.21', orderKind: 'average' };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31, 32], resent: false } as unknown };

const LIMIT_SELL: IbAssumedRowDto = {
  side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, remarks: [], outcome: 'filled', fillPrice: '730400', feeCents: 31,
  place: 'before-close', seen: { by: 'day-high' },
};
const TAKE_PROFIT = { side: 'sell', shares: 6, price: '73.0400', fee: '0.31', orderKind: 'take-profit' };
// The order the server counts a day's fills in: the filled limit orders first, then the close fills, each group as sent.
const LIMIT_LAST: IbAssumedDayDto = { ...IB_DAY_FILLED, rows: [...IB_DAY_FILLED.rows.filter((r) => r.outcome === 'filled'), LIMIT_SELL] };

describe('IbAssumedDialog lines', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async (day: IbAssumedDayDto = IB_DAY_FILLED) => {
    await act(async () =>
      root.render(d(IbAssumedDialog, { runId: 5, day, costPpm: 700, takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: () => (saved += 1) })),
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
  const lineCount = () => document.querySelectorAll('[data-testid="ibAssumedLine"]').length;
  const lineKinds = () => [...document.querySelectorAll('[data-testid^="ibAssumedKind-"]')].map((el) => (el as HTMLSelectElement).value);
  const tick = (i: number) => inputByTestId(`ibAssumedTick-${i}`);
  const bookText = () => elementByTestId('ibAssumedBook').textContent;
  const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;
  const fills = (call = 0) => (calls[call]!.body as { fills: Record<string, unknown>[] }).fills;

  beforeEach(() => {
    put.status = 201;
    put.json = { ids: [31, 32], resent: false };
    closed = 0;
    saved = 0;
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

  it('opens on the day with one line per assumed fill, at its fill price and fee, and no date field', async () => {
    await mount();
    expect(dialogText()).toContain('Fills of 2026-12-07');
    expect(dialogText()).toContain(
      'These are the orders sent that day, each marked with what the stored prices say. Tick the ones that filled, change the lines to what your broker shows, then book.',
    );
    expect(lineCount()).toBe(2);
    expect(line(0)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);
    expect(line(1)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);
    expect(document.querySelector('[role="dialog"] input[type="date"]')).toBeNull();
    expect(bookText()).toBe('Book');
  });

  it('sends what was changed in a line: the side, the shares, the price, a typed fee and the order', async () => {
    await mount();
    await h.choose('ibAssumedSide-0', 'sell');
    await h.type('ibAssumedShares-0', '2');
    await h.type('ibAssumedPrice-0', '71.81');
    await h.type('ibAssumedFee-0', '0.50');
    await h.choose('ibAssumedKind-0', 'quarter');
    await h.choose('ibAssumedKind-1', '');
    await h.submit();
    expect(fills()).toEqual([
      { side: 'sell', shares: 2, price: '71.81', fee: '0.50', orderKind: 'quarter' },
      { side: 'buy', shares: 5, price: '60.0000', fee: '0.21' },
    ]);
  });

  it('the fee follows the shares and the price until one is typed', async () => {
    await mount();
    await h.type('ibAssumedShares-0', '4');
    expect(h.value('ibAssumedFee-0')).toBe('0.17');
    expect(h.value('ibAssumedFee-1')).toBe('0.21');
    await h.type('ibAssumedFee-0', '1.00');
    await h.type('ibAssumedShares-0', '5');
    expect(h.value('ibAssumedFee-0')).toBe('1.00');
    await h.type('ibAssumedFee-0', '');
    expect(h.value('ibAssumedFee-0')).toBe('');
  });

  it('an emptied fee stays empty through a change of the shares and a refused Book, and is sent as no fee', async () => {
    await mount();
    await h.type('ibAssumedFee-0', '');
    expect(h.value('ibAssumedFee-0')).toBe('');
    expect(inputByTestId('ibAssumedFee-0').placeholder).toBe('auto $0.13');
    await h.type('ibAssumedShares-0', '4');
    expect(h.value('ibAssumedFee-0')).toBe('');
    expect(inputByTestId('ibAssumedFee-0').placeholder).toBe('auto $0.17');
    Object.assign(put, { status: 422, json: { error: 'ib-negative-cash' } });
    await h.submit();
    expect(h.value('ibAssumedFee-0')).toBe('');
    expect(fills()).toEqual([{ side: 'buy', shares: 4, price: '60.0000', orderKind: 'main' }, AVERAGE]);
  });

  it('an emptied fee with no shares to compute from shows "auto" alone', async () => {
    await mount();
    await h.type('ibAssumedFee-0', '');
    await h.type('ibAssumedShares-0', '');
    expect(inputByTestId('ibAssumedFee-0').placeholder).toBe('auto');
  });

  it('a fee of zero is typed as 0 and sent', async () => {
    await mount();
    await h.type('ibAssumedFee-0', '0');
    await h.submit();
    expect(fills()[0]).toEqual({ ...MAIN, fee: '0' });
  });

  it('removes a line', async () => {
    await mount();
    await h.clickId('ibAssumedRemove-0');
    expect(lineCount()).toBe(1);
    expect(line(0)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);
    await h.submit();
    expect(fills()).toEqual([AVERAGE]);
  });

  it('lists every order; an uncertain one starts unticked and a tick adds it as a line at its order price and the fee of the rate', async () => {
    await mount();
    const row = elementByTestId('ibAssumedOrder-7');
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'Sell', 'Limit order', '6', '$73.04', 'Take profit', 'Unlikely to have filled: no stored price of the day reached it', 'It filled',
    ]);
    expect(tick(7).checked).toBe(false);
    expect(tick(0).checked).toBe(true);

    await act(async () => tick(7).click());
    expect(tick(7).checked).toBe(true);
    expect(lineCount()).toBe(3);
    expect(line(0)).toEqual(['sell', '6', '73.0400', '0.31', 'take-profit']);

    await h.submit();
    expect(fills()[0]).toEqual({ side: 'sell', shares: 6, price: '73.0400', fee: '0.31', orderKind: 'take-profit' });
    expect(fills().slice(1)).toEqual([MAIN, AVERAGE]);
  });

  it('unticking takes the line away again, and removing the line unticks the order', async () => {
    await mount();
    await act(async () => tick(7).click());
    await act(async () => tick(7).click());
    expect(tick(7).checked).toBe(false);
    expect(lineCount()).toBe(2);

    await act(async () => tick(7).click());
    await h.clickId('ibAssumedRemove-0');
    expect(tick(7).checked).toBe(false);
    expect(lineCount()).toBe(2);
  });

  it('an order ticked and unticked again is not sent', async () => {
    await mount();
    await act(async () => tick(7).click());
    await act(async () => tick(7).click());
    await h.submit();
    expect(fills()).toEqual([MAIN, AVERAGE]);
  });

  it('gives an order the owner booked no line and does not send it', async () => {
    const rows = IB_DAY_FILLED.rows.map((row) => (row.outcome === 'uncertain' ? { ...row, outcome: 'booked' as const } : row));
    await mount({ ...IB_DAY_FILLED, rows });
    expect(lineCount()).toBe(2);
    expect(document.querySelector('[data-testid="ibAssumedTick-7"]')).toBeNull();
    expect(elementByTestId('ibAssumedMark-7').textContent).toBe('booked by you');
    await h.submit();
    expect(fills()).toEqual([MAIN, AVERAGE]);
  });

  it('gives no line to a day whose only row is one the owner booked', async () => {
    await mount({ ...IB_DAY_QUIET, rows: [{ ...IB_DAY_QUIET.rows[1]!, outcome: 'booked' }] });
    expect(lineCount()).toBe(0);
    expect(bookText()).toBe('Nothing filled that day');
  });

  it('"Add a fill" adds an empty line, whose fee is worked out as it is typed and whose order is left out', async () => {
    await mount();
    await h.click('Add a fill');
    expect(lineCount()).toBe(3);
    expect(line(2)).toEqual(['buy', '', '', '', '']);
    await h.type('ibAssumedShares-2', '2');
    await h.type('ibAssumedPrice-2', '55.55');
    expect(h.value('ibAssumedFee-2')).toBe('0.08');
    await h.submit();
    expect(fills()).toEqual([MAIN, AVERAGE, { side: 'buy', shares: 2, price: '55.55', fee: '0.08' }]);
    expect('orderKind' in fills()[2]!).toBe(false);
  });

  it('offers the order kinds of the fill dialog', async () => {
    await mount();
    expect([...select('ibAssumedKind-0').options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Not set'],
      ['main', 'Main buy'],
      ['average', 'Average-price buy'],
      ['ladder', 'Ladder buy'],
      ['quarter', 'Quarter sell'],
      ['take-profit', 'Take profit'],
      ['reverse-sell', 'Reverse sell'],
      ['reverse-buy', 'Reverse buy'],
    ]);
  });

  it('prefills a day the books cannot carry with what its close implies, a market-on-close order at the close', async () => {
    await mount(IB_DAY_MISFIT);
    expect(lineCount()).toBe(1);
    expect(line(0)).toEqual(['sell', '4', '55.0000', '0.15', 'reverse-sell']);
    expect(document.querySelectorAll('[data-testid^="ibAssumedOrder-"]').length).toBe(IB_DAY_MISFIT.rows.length);
    expect(tick(0).checked).toBe(true);
  });

  it('lists the filled limit orders first, then the close fills, and an unchanged "Book" sends them in that order', async () => {
    await mount(LIMIT_LAST);
    expect(lineCount()).toBe(3);
    expect(line(0)).toEqual(['sell', '6', '73.0400', '0.31', 'take-profit']);
    expect(line(1)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);
    expect(line(2)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);
    await h.submit();
    expect(fills()).toEqual([TAKE_PROFIT, MAIN, AVERAGE]);
  });

  it('a ticked uncertain order goes after the last limit line and before the close lines; an added line goes last', async () => {
    const quarter: IbAssumedRowDto = { ...LIMIT_SELL, kind: 'quarter', price: '718100', shares: 2, fillPrice: '718100', feeCents: 10 };
    const filled = IB_DAY_FILLED.rows.filter((r) => r.outcome === 'filled');
    await mount({ ...IB_DAY_FILLED, rows: [...filled, quarter, IB_ROW_UNCERTAIN] });
    expect(lineKinds()).toEqual(['quarter', 'main', 'average']);
    await act(async () => tick(3).click());
    expect(lineKinds()).toEqual(['quarter', 'take-profit', 'main', 'average']);
    await h.click('Add a fill');
    expect(lineKinds()).toEqual(['quarter', 'take-profit', 'main', 'average', '']);
    await act(async () => tick(3).click());
    expect(lineKinds()).toEqual(['quarter', 'main', 'average', '']);
  });

  it('names each remove button by its line, and heads the remove and tick columns for a screen reader', async () => {
    await mount();
    const buttons = [0, 1].map((i) => elementByTestId(`ibAssumedRemove-${i}`));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Remove fill 1', 'Remove fill 2']);
    const heads = [...document.querySelectorAll('[role="dialog"] th')].map((th) => th.textContent);
    expect(heads.filter((text) => text === '')).toEqual([]);
    expect(heads).toContain('Delete');
    expect(heads).toContain('It filled');
    expect(lookup('ko', 'ib.assumed.removeLine', { n: 2 })).toBe('2번째 체결 삭제');
  });
});
