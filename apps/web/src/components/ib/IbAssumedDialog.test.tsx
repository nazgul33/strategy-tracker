// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';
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

const URL_07 = '/api/ib/runs/5/assumed/2026-12-07';
const MAIN = { side: 'buy', shares: 3, price: '60.0000', fee: '0.13', orderKind: 'main' };
const AVERAGE = { side: 'buy', shares: 5, price: '60.0000', fee: '0.21', orderKind: 'average' };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31, 32] } as unknown };

describe('IbAssumedDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async (day: IbAssumedDayDto = IB_DAY_FILLED) => {
    await act(async () =>
      root.render(d(IbAssumedDialog, { runId: 5, day, costPpm: 700, onClose: () => (closed += 1), onSaved: () => (saved += 1) })),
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
  const tick = (i: number) => inputByTestId(`ibAssumedTick-${i}`);
  const bookText = () => elementByTestId('ibAssumedBook').textContent;
  const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;
  const fills = (call = 0) => (calls[call]!.body as { fills: Record<string, unknown>[] }).fills;

  beforeEach(() => {
    put.status = 201;
    put.json = { ids: [31, 32] };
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
    expect(dialogText()).toContain('These are the fills the close implies. Change them to what your broker shows, then book.');
    expect(lineCount()).toBe(2);
    expect(line(0)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);
    expect(line(1)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);
    expect(document.querySelector('[role="dialog"] input[type="date"]')).toBeNull();
    expect(bookText()).toBe('Book');
  });

  it('"Book" sends the lines for the day, none of them with a date, then reports and closes', async () => {
    await mount();
    await h.submit();
    expect([...calls]).toEqual([{ method: 'PUT', url: URL_07, body: { fills: [MAIN, AVERAGE] } }]);
    for (const fill of fills()) expect('filledOn' in fill).toBe(false);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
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
    expect(h.value('ibAssumedFee-0')).toBe('0.21');
  });

  it('removes a line', async () => {
    await mount();
    await h.clickId('ibAssumedRemove-0');
    expect(lineCount()).toBe(1);
    expect(line(0)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);
    await h.submit();
    expect(fills()).toEqual([AVERAGE]);
  });

  it('lists an uncertain order unticked; a tick adds it as a line at its order price and the fee of the rate', async () => {
    await mount();
    const row = elementByTestId('ibAssumedUncertain-0');
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Sell', 'Limit order', '6', '$73.04', 'Take profit', 'It filled']);
    expect(tick(0).checked).toBe(false);

    await act(async () => tick(0).click());
    expect(tick(0).checked).toBe(true);
    expect(lineCount()).toBe(3);
    expect(line(2)).toEqual(['sell', '6', '73.0400', '0.31', 'take-profit']);

    await h.submit();
    expect(fills()[2]).toEqual({ side: 'sell', shares: 6, price: '73.0400', fee: '0.31', orderKind: 'take-profit' });
  });

  it('unticking takes the line away again, and removing the line unticks the order', async () => {
    await mount();
    await act(async () => tick(0).click());
    await act(async () => tick(0).click());
    expect(tick(0).checked).toBe(false);
    expect(lineCount()).toBe(2);

    await act(async () => tick(0).click());
    await h.clickId('ibAssumedRemove-2');
    expect(tick(0).checked).toBe(false);
    expect(lineCount()).toBe(2);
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
    expect(document.querySelector('[data-testid^="ibAssumedUncertain-"]')).toBeNull();
  });

  it('with no line the button reads "Nothing filled that day" and asks before it sends an empty list', async () => {
    await mount(IB_DAY_QUIET);
    expect(lineCount()).toBe(0);
    expect(bookText()).toBe('Nothing filled that day');
    await h.submit();
    expect(dialogText()).toContain('Record that nothing filled on 2026-12-09? The assumed fills of that day stop counting.');
    expect(calls).toHaveLength(0);

    await h.click('Cancel');
    expect(closed).toBe(0);
    expect(bookText()).toBe('Nothing filled that day');
    expect(tick(0).checked).toBe(false);

    await h.submit();
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'PUT', url: '/api/ib/runs/5/assumed/2026-12-09', body: { fills: [] } }]);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('a flagged day without rows and a day emptied by hand read "Nothing filled that day" too', async () => {
    await mount(IB_DAY_NO_CLOSE);
    expect(bookText()).toBe('Nothing filled that day');
    act(() => root.unmount());
    root = createRoot(container);

    await mount();
    await h.clickId('ibAssumedRemove-1');
    await h.clickId('ibAssumedRemove-0');
    expect(bookText()).toBe('Nothing filled that day');
    await h.click('Add a fill');
    expect(bookText()).toBe('Book');
  });

  it('stops at the first line that fails a client check, marks it and sends nothing', async () => {
    await mount();
    await h.type('ibAssumedShares-1', '0');
    await h.submit();
    expect(h.errorText()).toBe('Enter at least 1 share.');
    const marked = [...document.querySelectorAll('[data-testid="ibAssumedLine"]')].map((tr) => tr.getAttribute('aria-invalid'));
    expect(marked).toEqual([null, 'true']);
    expect(calls).toHaveLength(0);

    await h.type('ibAssumedShares-1', '5');
    await h.type('ibAssumedPrice-0', 'abc');
    await h.submit();
    expect(h.errorText()).toBe('Enter a price like 226.81.');
    await h.type('ibAssumedPrice-0', '60');
    await h.type('ibAssumedFee-1', '-1');
    await h.submit();
    expect(h.errorText()).toBe('Enter the fee as a number (0 is fine).');
    expect(calls).toHaveLength(0);
    expect(closed).toBe(0);
  });

  it('words a refusal of the server and stays open', async () => {
    put.status = 422;
    put.json = { error: 'ib-settle-first' };
    await mount();
    await h.submit();
    expect(h.errorText()).toBe(
      'An earlier day is still running on assumed fills, and this change depends on it or does not fit it. Settle the assumed days on the Pending tab first, oldest first.',
    );
    expect(saved).toBe(0);
    expect(closed).toBe(0);
    expect(line(0)).toEqual(['buy', '3', '60.0000', '0.13', 'main']);

    put.json = { error: 'ib-day-not-assumed' };
    await h.submit();
    expect(h.errorText()).toBe('That day is not running on assumed fills any more. Reload the page.');
    put.json = { error: 'ib-negative-shares' };
    await h.submit();
    expect(h.errorText()).toBe('This change would leave the run with fewer than 0 shares. Check the sells that come after it.');

    put.status = 201;
    put.json = { ids: [31, 32] };
    await h.submit();
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('words a refusal of "nothing filled" under the question', async () => {
    put.status = 422;
    put.json = { error: 'ib-settle-first' };
    await mount(IB_DAY_QUIET);
    await h.submit();
    await h.click('Confirm');
    expect(h.errorText()).toContain('An earlier day is still running on assumed fills');
    expect(dialogText()).toContain('Record that nothing filled on 2026-12-09?');
    expect(saved).toBe(0);
    expect(closed).toBe(0);
  });
});
