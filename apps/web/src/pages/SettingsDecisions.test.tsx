// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { setInputValue, textareaByTestId } from '../testing/dom';
import { HELD_SINCE, notSeen, pricesChanged, splitBoard, splitEntryRow } from '../testing/splitCalendar';
import { accountsRoute } from '../testing/brokerAccounts';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SettingsPage } = await import('./Settings');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SETTINGS = {
  visionBaseUrl: 'http://env-host/v1', visionModel: 'env-model', digestLang: 'en', visionTimeoutSec: 60, hasVisionApiKey: false,
  defaultCostPpm: 700, barTickers: ['TQQQ'],
  inEffect: {
    visionBaseUrl: { value: 'http://env-host/v1', source: 'settings' }, visionModel: { value: 'env-model', source: 'settings' },
    visionApiKey: { source: 'none' }, digestLang: { value: 'en', source: 'settings' },
  },
};
const held = { ticker: 'QID', source: 'run', count30m: 5, count1h: 1, oldest30m: null, newest30m: null, state: 'terms-changed', why: null, explanation: null,
  hold: { since: HELD_SINCE, compared: 120, differed: 118, factorPpm: 500_000 } };

const question = (token: string) => ({ token, since: HELD_SINCE, listed: 12, missing: 9, examples: [{ ticker: 'AAA', effectiveOn: '2026-12-10' }], answer: null, answeredAt: null });

describe('SettingsPage: decisions and the split calendar', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let gets: string[];
  let board: Route;
  let status: Route;
  let decide: Route;

  beforeEach(() => {
    board = { url: '/api/split-calendar', json: splitBoard({ decisions: [notSeen()], entries: [splitEntryRow('decision', { id: 8 })] }) };
    status = { url: '/api/price-bars/status', json: { tickers: [held] } };
    decide = { method: 'POST', url: '/decision', json: { ok: true } };
    const restart = { method: 'POST' as const, url: '/api/price-bars/QID/restart', json: { ok: true } };
    const put = { method: 'PUT' as const, url: '/api/settings', json: { ok: true } };
    const refusalAnswer = { method: 'POST' as const, url: '/api/split-calendar/refusal', json: { result: 'accepted-later' } };
    calls = installFetchStub([refusalAnswer, decide, restart, put, { url: '/api/settings', json: SETTINGS }, board, status, accountsRoute()]);
    gets = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') gets.push(String(input));
      return inner(input, init);
    }) as typeof fetch;
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  const render = async (lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(d(LangProvider, null, d(SettingsPage))));
    await flush();
  };
  const count = (part: string) => gets.filter((u) => u.includes(part)).length;
  const press = async (scope: string, label: string) => {
    const b = [...container.querySelectorAll(`${scope} button`)].find((x) => x.textContent === label)!;
    await act(async () => (b as HTMLElement).click());
    await flush();
  };
  const titles = () => [...container.querySelectorAll('h2')].map((h) => h.textContent);

  it('shows "Needs your decision", then "Split calendar", above the candle table', async () => {
    await render();
    expect(titles()).toEqual(['Settings', 'Needs your decision', 'Split calendar', 'Price candles', 'Accounts']);
    expect(container.querySelector('[data-testid="decision-not-seen-8"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="split-entry-8"]')).not.toBeNull();
  });

  it('shows no "Needs your decision" when there is none, and still the calendar', async () => {
    board.json = splitBoard({ entries: [splitEntryRow('upcoming')] });
    await render();
    expect(titles()).toEqual(['Settings', 'Split calendar', 'Price candles', 'Accounts']);
  });

  it('a decision posts once and reads both the decisions and the candle table again', async () => {
    await render();
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([1, 1]);
    board.json = splitBoard({ entries: [splitEntryRow('dismissed', { id: 8 })] });
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([['POST', '/api/split-calendar/8/decision', { action: 'dismiss' }]]);
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
    expect(container.querySelector('[data-testid="decision-not-seen-8"]')).toBeNull();
    expect(container.querySelector('[data-testid="split-entry-8"]')?.textContent).toContain('Dismissed');
  });

  it('a dismissal from the calendar table does the same', async () => {
    await render();
    await press('[data-testid="split-entry-8"]', 'Dismiss');
    expect(calls.map((c) => [c.url, c.body])).toEqual([['/api/split-calendar/8/decision', { action: 'dismiss' }]]);
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
  });

  it('"Start again" asks, posts the restart on confirm and reads both again', async () => {
    board.json = splitBoard({ decisions: [pricesChanged()] });
    await render();
    expect(container.querySelector('[data-testid="bars-QID"]')?.textContent).toContain('Stopped: needs your decision');
    expect(container.querySelector('[data-testid="bars-QID"] button')).toBeNull();
    await press('[data-testid="decision-prices-changed-QID"]', 'Start again');
    expect(calls).toHaveLength(0);
    board.json = splitBoard();
    status.json = { tickers: [{ ...held, state: 'backfilling', hold: null }] };
    const confirm = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Delete and start again')!;
    await act(async () => (confirm as HTMLElement).click());
    await flush();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/price-bars/QID/restart']]);
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
    expect(titles()).not.toContain('Needs your decision');
    expect(container.querySelector('[data-testid="bars-QID"]')?.textContent).toContain('Filling in history');
  });

  it('a 409 says that this was decided already and reads both again; the line stays when the list is empty by then', async () => {
    decide.status = 409;
    decide.json = { error: 'not-open' };
    await render();
    board.json = splitBoard();
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
    expect(container.querySelector('[data-decisions-note]')?.textContent).toBe('This was decided already.');
    expect(container.querySelector('[data-testid="decision-not-seen-8"]')).toBeNull();
  });

  it('a 409 from the calendar table shows the one line, too', async () => {
    decide.status = 409;
    decide.json = { error: 'not-open' };
    await render();
    await press('[data-testid="split-entry-8"]', 'Dismiss');
    expect(container.querySelectorAll('[data-decisions-note]')).toHaveLength(1);
    expect(container.querySelector('[data-decisions-note]')?.textContent).toBe('This was decided already.');
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
  });

  it('the 409 line is taken away by the next decision that succeeds', async () => {
    decide.status = 409;
    decide.json = { error: 'not-open' };
    await render();
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect(container.querySelector('[data-decisions-note]')?.textContent).toBe('This was decided already.');
    decide.status = 200;
    decide.json = { ok: true };
    await press('[data-testid="decision-not-seen-8"]', 'Keep watching');
    expect(calls.map((c) => c.body)).toEqual([{ action: 'dismiss' }, { action: 'watch' }]);
    expect(container.querySelector('[data-decisions-note]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('any other failure shows one error and reads nothing again', async () => {
    decide.status = 500;
    decide.json = { error: 'boom' };
    await render();
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([1, 1]);
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('the buttons are back on after a failure, so that the decision can be sent again', async () => {
    decide.status = 500;
    decide.json = { error: 'boom' };
    await render();
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(([...container.querySelectorAll('[data-testid="split-decisions"] button, [data-testid="split-calendar"] button')] as HTMLButtonElement[]).map((b) => b.disabled)).toEqual([false, false, false]);
    decide.status = 200;
    decide.json = { ok: true };
    await press('[data-testid="decision-not-seen-8"]', 'Dismiss');
    expect(calls).toHaveLength(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  const buttonsDisabled = (scope: string) => ([...container.querySelectorAll(`${scope} button`)] as HTMLButtonElement[]).map((b) => b.disabled);

  it('a request held open from the list turns off every button of the list and of the table, and is sent once', async () => {
    board.json = splitBoard({
      decisions: [notSeen(), pricesChanged()],
      entries: [splitEntryRow('decision', { id: 8 }), splitEntryRow('upcoming', { id: 3, ticker: 'UPC' })],
    });
    await render();
    const gate = holdNext('POST', '/decision');
    await press('[data-testid="decision-not-seen-8"]', 'Keep watching');
    expect(buttonsDisabled('[data-testid="split-decisions"]')).toEqual([true, true, true]);
    expect(buttonsDisabled('[data-testid="split-calendar"]')).toEqual([true, true]);
    for (const b of container.querySelectorAll('[data-testid="split-calendar"] button')) await act(async () => (b as HTMLElement).click());
    await act(async () => gate.release());
    await flush();
    expect(calls).toHaveLength(1);
    expect(buttonsDisabled('[data-testid="split-calendar"]')).toEqual([false, false]);
  });

  it('and a request held open from the table turns off the list\'s buttons, "Start again" included', async () => {
    board.json = splitBoard({ decisions: [notSeen(), pricesChanged()], entries: [splitEntryRow('upcoming', { id: 3, ticker: 'UPC' })] });
    await render();
    const gate = holdNext('POST', '/decision');
    await press('[data-testid="split-entry-3"]', 'Dismiss');
    expect(buttonsDisabled('[data-testid="split-decisions"]')).toEqual([true, true, true]);
    await act(async () => gate.release());
    await flush();
    expect(buttonsDisabled('[data-testid="split-decisions"]')).toEqual([false, false, false]);
  });

  it('saving the settings reads the decisions again too', async () => {
    await render();
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL'));
    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect([count('/api/split-calendar'), count('/api/price-bars/status')]).toEqual([2, 2]);
  });

  it('a board that cannot be read shows an error note and leaves the rest of the page as it is', async () => {
    board.status = 500;
    board.json = { error: 'boom' };
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(titles()).toContain('Price candles');
    expect(container.querySelector('form')).not.toBeNull();
    expect(container.querySelector('[data-testid="bars-QID"]')).not.toBeNull();
  });

  it('the line of an answered refusal question does not stay on a newer question', async () => {
    board.json = splitBoard({ refusal: question('a1b2c3d4e5f6') });
    await render();
    // The acceptance is stored for the next read; the board read after the answer carries a newer question.
    board.json = splitBoard({ refusal: question('0f9e8d7c6b5a') });
    await press('[data-testid="split-refusal"]', 'Accept the new list');
    expect(calls.at(-1)).toMatchObject({ method: 'POST', url: '/api/split-calendar/refusal' });
    expect(container.querySelector('[data-testid="split-refusal"]')).not.toBeNull();
    expect(container.querySelector('[data-refusal-later]')).toBeNull();
  });

  it('a board whose re-read failed shows only its error, with no list of the earlier read; the next read that works brings the lists back', async () => {
    await render();
    expect(titles()).toContain('Needs your decision');
    const good = board.json;
    board.status = 500;
    board.json = { error: 'boom' };
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(titles()).not.toContain('Needs your decision');
    expect(titles()).not.toContain('Split calendar');
    expect(titles()).toContain('Price candles');
    expect(container.querySelector('[data-testid="decision-not-seen-8"], [data-testid="split-entry-8"]')).toBeNull();
    // The window's focus refreshes at most once in 30 seconds: a save of the settings raises the same counter.
    board.status = 200;
    board.json = good;
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL'));
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(titles()).toContain('Needs your decision');
    expect(titles()).toContain('Split calendar');
  });

  it('is worded in Korean', async () => {
    await render('ko');
    expect(titles()).toEqual(['설정', '결정이 필요한 항목', '분할 일정', '가격 캔들', '계좌']);
  });
});
