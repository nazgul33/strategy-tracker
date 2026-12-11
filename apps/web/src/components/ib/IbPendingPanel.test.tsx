// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');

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

const EMPTY = 'No day is running on assumed fills.';
const ASK = 'Book the assumed fills of these days as they stand? Uncertain orders are not booked. Screenshot fills of these days that match a fill booked here will then show as "already booked": reject those.';
const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [], resent: false } as unknown };

describe('IbPendingPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const mount = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail, onChanged: () => (changed += 1) })));
    await h.flush();
  };
  const mountDays = (days: IbAssumedDayDto[]) => mount(ibAssumedDetail(days));
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const day = (date: string) => byId(`ibAssumedDay-${date}`);
  const dayIds = () => [...document.querySelectorAll('[data-testid^="ibAssumedDay-"]')].map((e) => e.getAttribute('data-testid'));
  const cells = (tr: Element) => [...tr.querySelectorAll('td')].map((td) => td.textContent);
  const lines = (date: string) => [...day(date)!.querySelectorAll('tbody tr')].map(cells);
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  beforeEach(() => {
    post.status = 200;
    post.json = IB_SETTLE_RESULT;
    changed = 0;
    calls = installFetchStub([put, post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('says so when no day is assumed, with no button', async () => {
    await mountDays([]);
    expect(byId('ibPendingPanel')!.getAttribute('data-run-id')).toBe('5');
    expect(container.textContent).toContain(EMPTY);
    expect(byId('ibFilledAsAssumed')).toBeNull();
    expect(byId('ibNotCountedYet')).toBeNull();
    expect(dayIds()).toEqual([]);
  });

  it('notes the day whose close is not stored yet, with or without assumed days', async () => {
    await mount(ibAssumedDetail([], { plan: ibPlan({ notCountedYet: '2026-12-09' }) }));
    expect(byId('ibNotCountedYet')!.textContent).toBe("The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet.");
    expect(container.textContent).toContain(EMPTY);

    await mount(ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ assumedDays: [IB_DAY_FILLED], notCountedYet: '2026-12-08' }) }));
    expect(byId('ibNotCountedYet')!.textContent).toContain('The close of 2026-12-08 is not stored yet');
    expect(container.textContent).not.toContain(EMPTY);
  });

  it('shows a day with its close and high and words what is assumed for each order, the unfilled ladder rows folded', async () => {
    await mountDays([IB_DAY_FILLED]);
    expect(day('2026-12-07')!.querySelector('h3')!.textContent).toBe('2026-12-07 · close $60.00 · high $61.20');
    expect([...day('2026-12-07')!.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Side', 'Order type', 'Shares', 'Price', 'Row', 'Status']);
    expect(lines('2026-12-07')).toEqual([
      ['Buy', 'Limit on close (LOC)', '3', '$71.80', 'Main buy', 'filled 3 @ $60.00'],
      ['Buy', 'Limit on close (LOC)', '5', '$60.86', 'Average-price buy', 'filled 5 @ $60.00'],
      ['3 ladder rows not filled'],
      ['Buy', 'Limit on close (LOC)', '1', '$40.00', 'Ladder buy', 'not placed (outside the acceptance range)'],
      ['Sell', 'Limit on close (LOC)', '2', '$71.81', 'Quarter sell', 'not filled'],
      ['Sell', 'Limit order', '6', '$73.04', 'Take profit', 'uncertain (not reached while the order was live, as far as the stored prices show)'],
    ]);
    expect(day('2026-12-07')!.querySelectorAll('[data-testid="ibAssumedFold"]')).toHaveLength(1);
    expect(byId('ibAssumedFlag-2026-12-07')).toBeNull();
    expect(byId('ibEditAndBook-2026-12-07')!.textContent).toBe('Edit and book');
  });

  it('words one folded ladder row, a market-on-close order and an order the owner booked', async () => {
    const rows = [
      { ...IB_DAY_MISFIT.rows[0]! },
      { ...IB_DAY_MISFIT.rows[1]! },
      { ...IB_DAY_FILLED.rows[7]!, outcome: 'booked' as const },
    ];
    await mountDays([{ ...IB_DAY_MISFIT, flag: null, rows }]);
    expect(lines('2026-12-08')).toEqual([
      ['Sell', 'Market on close (MOC)', '4', 'market on close', 'Reverse sell', 'filled 4 @ $55.00'],
      ['1 ladder row not filled'],
      ['Sell', 'Limit order', '6', '$73.04', 'Take profit', 'booked by you'],
    ]);
    expect(day('2026-12-08')!.querySelector('h3')!.textContent).toBe('2026-12-08 · close $55.00');
  });

  it('shows a flagged day with its flag in words, the button and no table, also when it has rows', async () => {
    await mountDays([IB_DAY_NO_CLOSE]);
    expect(day('2026-12-08')!.querySelector('h3')!.textContent).toBe('2026-12-08');
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
    expect(day('2026-12-08')!.querySelector('table')).toBeNull();
    expect(byId('ibEditAndBook-2026-12-08')).not.toBeNull();
    expect(byId('ibFilledAsAssumed')).toBeNull();

    await mountDays([IB_DAY_MISFIT]);
    expect(day('2026-12-08')!.querySelector('h3')!.textContent).toBe('2026-12-08 · close $55.00');
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toContain('The books cannot carry what the close implies');
    expect(day('2026-12-08')!.querySelector('table')).toBeNull();
  });

  it('a misfit day reads the split text while an assumed split blocks the books, the general text otherwise', async () => {
    await mount(ibAssumedDetail([IB_DAY_MISFIT], { plan: ibPlan({ blocked: 'split-books', assumedDays: [IB_DAY_MISFIT] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe(
      "An assumed split leaves the books below zero, so nothing is assumed for this day. Answer the split above first, then book this day's fills.",
    );
    await mount(ibAssumedDetail([IB_DAY_MISFIT], { plan: ibPlan({ blocked: 'paused', assumedDays: [IB_DAY_MISFIT] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toContain('The books cannot carry what the close implies');
    await mount(ibAssumedDetail([{ ...IB_DAY_NO_CLOSE }], { plan: ibPlan({ blocked: 'split-books', assumedDays: [IB_DAY_NO_CLOSE] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
  });

  it('lists the days as given, oldest first, a day with nothing assumed filled like any other', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    expect(dayIds()).toEqual(['ibAssumedDay-2026-12-07', 'ibAssumedDay-2026-12-08', 'ibAssumedDay-2026-12-09']);
    expect(lines('2026-12-09').map((line) => line.at(-1))).toEqual(['not filled', 'uncertain (not reached while the order was live, as far as the stored prices show)']);
    expect(byId('ibEditAndBook-2026-12-09')).not.toBeNull();
  });

  it('counts the unflagged days on the button', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    expect(byId('ibFilledAsAssumed')!.textContent).toBe('Filled as assumed (2 days)');
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    expect(byId('ibFilledAsAssumed')!.textContent).toBe('Filled as assumed (1 day)');
    await mountDays([IB_DAY_QUIET]);
    expect(byId('ibFilledAsAssumed')!.textContent).toBe('Filled as assumed (1 day)');
  });

  it('"Filled as assumed" asks first, posts the newest unflagged day, shows the result and reports the change', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    await h.clickId('ibFilledAsAssumed');
    expect(dialogText()).toContain(ASK);
    expect(calls).toHaveLength(0);

    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(calls).toHaveLength(0);
    expect(byId('ibAssumedResult')).toBeNull();

    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/assumed', body: { through: '2026-12-09' } }]);
    expect(h.dialogOpen()).toBe(false);
    expect([...byId('ibAssumedResult')!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Booked: 2026-12-07 (2 fills), 2026-12-09 (nothing filled).',
      'Left for you to book: 2026-12-08.',
    ]);
    expect(changed).toBe(1);
  });

  it('keeps the result when the page hands it the days that are left', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    await mountDays([IB_DAY_NO_CLOSE]);
    expect(dayIds()).toEqual(['ibAssumedDay-2026-12-08']);
    expect(byId('ibAssumedResult')!.textContent).toContain('Booked: 2026-12-07 (2 fills)');
    expect(byId('ibFilledAsAssumed')).toBeNull();
  });

  it('says that nothing was left when the server booked no day', async () => {
    post.json = { days: [], left: [], fillIds: [] };
    await mountDays([IB_DAY_QUIET]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(byId('ibAssumedResult')!.textContent).toBe('Nothing was left to book.');
    expect(changed).toBe(1);
  });

  it('words a refusal in the question, which stays open, and forgets it when asked again', async () => {
    post.status = 422;
    post.json = { error: 'ib-settle-flagged-first' };
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(alertText()).toBe('Some days could not be assumed, and booking the others first would change the figures. Book those days first, with "Edit and book".');
    expect(dialogText()).toContain(ASK);
    expect(byId('ibAssumedResult')).toBeNull();
    expect(changed).toBe(0);
    // The newest day is flagged, so the button books through the day before it.
    expect(calls[0]!.body).toEqual({ through: '2026-12-07' });

    await h.click('Cancel');
    await h.clickId('ibFilledAsAssumed');
    expect(alertText()).toBeUndefined();

    post.json = { error: 'ib-settle-with-later' };
    await h.click('Confirm');
    expect(alertText()).toBe('These days can only be booked together with the later assumed days. Reload the page and try again.');
  });

  it('words a failure that leaves the booking in doubt and reports a change, so the page re-reads; the question stays open', async () => {
    post.status = 500;
    post.json = {};
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(alertText()).toBe('The server had a problem (http-500). Try again; if it keeps failing, check the server log.');
    expect(dialogText()).toContain(ASK);
    expect(byId('ibAssumedResult')).toBeNull();
    expect(changed).toBe(1);

    goOffline('POST', '/assumed');
    await h.click('Confirm');
    expect(alertText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(changed).toBe(2);
  });

  it('two presses of "Confirm" in a row send one request', async () => {
    const hold = holdNext('POST', '/assumed');
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibFilledAsAssumed');
    const confirm = h.button('Confirm');
    // Before the page has drawn the first press: the button is not disabled yet.
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    hold.release();
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(changed).toBe(1);
    expect(byId('ibAssumedResult')).not.toBeNull();
  });

  it('"Edit and book" opens the dialog of that day, and a booking there reports the change and closes it', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    expect(dialogText()).toContain('Fills of 2026-12-07');
    expect(h.value('ibAssumedShares-0')).toBe('3');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);

    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/assumed/2026-12-07');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(1);
  });

  it('a booking by hand clears the result of an earlier "Filled as assumed"', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(byId('ibAssumedResult')).not.toBeNull();
    await h.clickId('ibEditAndBook-2026-12-08');
    await h.submit();
    await h.click('Confirm');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/assumed', '/api/ib/runs/5/assumed/2026-12-08']);
    expect(byId('ibAssumedResult')).toBeNull();
    expect(changed).toBe(2);
  });
});
