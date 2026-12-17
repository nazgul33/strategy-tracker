// IbAssumedDialog: what "Book" sends, the nothing-filled question, the client checks, and what a refusal or a failure does.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { elementByTestId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { goOffline } from '../../testing/offline';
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

const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';
const URL_07 = '/api/ib/runs/5/assumed/2026-12-07';
const MAIN = { side: 'buy', shares: 3, price: '60.0000', fee: '0.13', orderKind: 'main' };
const AVERAGE = { side: 'buy', shares: 5, price: '60.0000', fee: '0.21', orderKind: 'average' };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31, 32], resent: false } as unknown };

describe('IbAssumedDialog booking', () => {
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
  const tick = (i: number) => inputByTestId(`ibAssumedTick-${i}`);
  const bookText = () => elementByTestId('ibAssumedBook').textContent;
  const dialogText = () => document.querySelector('[role="dialog"]')!.textContent;
  const fills = (call = 0) => (calls[call]!.body as { fills: Record<string, unknown>[] }).fills;
  // The fields of a line that are marked as failing: shares, price, fee.
  const marked = (i: number) => ['Shares', 'Price', 'Fee'].map((field) => inputByTestId(`ibAssumed${field}-${i}`).getAttribute('aria-invalid'));
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;
  const submitButton = () => document.querySelector('[role="dialog"] button[type="submit"]') as HTMLButtonElement;
  // Two presses before the page has drawn the first one: the button is not disabled yet.
  const pressTwice = async (button: HTMLButtonElement) => {
    await act(async () => {
      button.click();
      button.click();
    });
  };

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

  it('"Book" sends the lines for the day, none of them with a date, then reports and closes', async () => {
    await mount();
    await h.submit();
    expect([...calls]).toEqual([{ method: 'PUT', url: URL_07, body: { fills: [MAIN, AVERAGE] } }]);
    for (const fill of fills()) expect('filledOn' in fill).toBe(false);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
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
    expect(tick(1).checked).toBe(false);

    await h.submit();
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'PUT', url: '/api/ib/runs/5/assumed/2026-12-09', body: { fills: [] } }]);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('moves focus with the step: to Cancel on the nothing-filled question, to "Add a fill" on the way back', async () => {
    await mount(IB_DAY_QUIET);
    await h.submit();
    expect(document.activeElement).toBe(h.button('Cancel'));
    await h.click('Cancel');
    expect(document.activeElement).toBe(elementByTestId('ibAssumedAddLine'));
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

  it('stops at the first line that fails a client check, marks its fields and sends nothing', async () => {
    await mount();
    await h.type('ibAssumedShares-1', '0');
    await h.submit();
    expect(h.errorText()).toBe('Enter at least 1 share.');
    expect(alertText()).toBe('Enter at least 1 share.');
    expect(marked(0)).toEqual([null, null, null]);
    expect(marked(1)).toEqual(['true', null, null]);
    expect(calls).toHaveLength(0);

    await h.type('ibAssumedShares-1', '5');
    await h.type('ibAssumedPrice-0', 'abc');
    await h.submit();
    expect(h.errorText()).toBe('Enter a price like 226.81.');
    expect(marked(0)).toEqual([null, 'true', null]);
    expect(marked(1)).toEqual([null, null, null]);
    await h.type('ibAssumedPrice-0', '60');
    await h.type('ibAssumedFee-1', '-1');
    await h.submit();
    expect(h.errorText()).toBe('Enter the fee as a number (0 is fine).');
    expect(marked(0)).toEqual([null, null, null]);
    expect(marked(1)).toEqual([null, null, 'true']);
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

    // This refusal says the page is stale: it re-reads, and the error stays.
    put.json = { error: 'ib-day-not-assumed' };
    await h.submit();
    expect(h.errorText()).toBe('That day is not running on assumed fills any more. Reload the page.');
    expect(saved).toBe(1);
    put.json = { error: 'ib-negative-shares' };
    await h.submit();
    expect(h.errorText()).toBe('This change would leave the run with fewer than 0 shares. Check the sells that come after it.');
    expect(saved).toBe(1);

    put.status = 201;
    put.json = { ids: [31, 32], resent: false };
    await h.submit();
    expect(saved).toBe(2);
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

  it('a failure that leaves the booking in doubt asks the page to re-read, and the dialog stays open with the error', async () => {
    put.status = 500;
    put.json = {};
    await mount();
    await h.submit();
    expect(h.errorText()).toBe(SERVER_ERROR);
    expect(saved).toBe(1);
    expect(closed).toBe(0);
    expect(line(1)).toEqual(['buy', '5', '60.0000', '0.21', 'average']);

    goOffline('PUT', '/assumed/');
    await h.submit();
    expect(h.errorText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(saved).toBe(2);
    expect(closed).toBe(0);
  });

  it('a failure in doubt of "nothing filled" asks the page to re-read too and stays on the question', async () => {
    put.status = 500;
    put.json = {};
    await mount(IB_DAY_QUIET);
    await h.submit();
    await h.click('Confirm');
    expect(h.errorText()).toBe(SERVER_ERROR);
    expect(dialogText()).toContain('Record that nothing filled on 2026-12-09?');
    expect(saved).toBe(1);
    expect(closed).toBe(0);
  });

  it('two presses of "Book" in a row send one request', async () => {
    const hold = holdNext('PUT', '/assumed/');
    await mount();
    await pressTwice(submitButton());
    hold.release();
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('two presses of the nothing-filled "Confirm" in a row send one request', async () => {
    const hold = holdNext('PUT', '/assumed/');
    await mount(IB_DAY_QUIET);
    await h.submit();
    await pressTwice(h.button('Confirm'));
    hold.release();
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('a request that failed can be sent again', async () => {
    put.status = 422;
    put.json = { error: 'ib-settle-first' };
    await mount();
    await pressTwice(submitButton());
    put.status = 201;
    put.json = { ids: [31, 32], resent: false };
    await h.submit();
    expect(calls).toHaveLength(2);
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });
});
