// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import ko from '../i18n/ko.json';
import en from '../i18n/en.json';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PriceBarsStatus } = await import('./PriceBarsStatus');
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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const row = (ticker: string, over: Record<string, unknown> = {}) => ({
  ticker, source: 'run', count30m: 1234, count1h: 56, oldest30m: '2026-10-05T13:30:00.000Z', newest30m: '2026-11-09T20:00:00.000Z',
  state: 'ok', why: null, hold: null, ...over,
});
const held = (ticker: string, hold: Record<string, unknown>) => row(ticker, { state: 'terms-changed', hold });
// 2026-12-02T01:00Z is 1 December 20:00 in New York and already 2 December in UTC and Seoul: the date shown is New York's
const SINCE = '2026-12-02T01:00:00.000Z';

describe('PriceBarsStatus: reasons, holds and the restart', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let status: Route;
  let restart: Route;
  let calls: FetchCalls;

  beforeEach(() => {
    status = { url: '/api/price-bars/status', json: { tickers: [] } };
    restart = { method: 'POST', url: '/api/price-bars/QID/restart', json: { ok: true } };
    calls = installFetchStub([restart, status]);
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
    await act(async () => root.render(d(LangProvider, null, d(PriceBarsStatus))));
    await flush();
  };
  const cell = (ticker: string) => container.querySelector(`[data-testid="bars-${ticker}"] td:last-child`)!;
  const text = (ticker: string, attr: string) => cell(ticker).querySelector(`[${attr}]`)?.textContent;
  const dialog = () => document.querySelector('[role="dialog"]');
  const button = (label: string) => [...(dialog() ?? container).querySelectorAll('button')].find((b) => b.textContent === label)!;
  const click = async (el: Element) => {
    await act(async () => (el as HTMLElement).click());
    await flush();
  };

  const escape = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
  };

  it('a held row shows the hold line with the New York date, the counts and the factor, the split line and the button', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    expect(text('QID', 'data-bars-hold')).toBe('Since 2026-12-01: 118 of 120 candles came back at ×0.50.');
    expect(text('QID', 'data-bars-hint')).toBe('Looks like a 2-for-1 split.');
    expect(cell('QID').querySelector('button')?.textContent).toBe('Start again');
  });

  it('a reverse split and a factor that is neither: the reverse line, and no line', async () => {
    status.json = {
      tickers: [
        held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 4_000_000 }),
        held('ODD', { since: SINCE, compared: 10, differed: 9, factorPpm: 1_500_000 }),
      ],
    };
    await render();
    expect(text('QID', 'data-bars-hold')).toBe('Since 2026-12-01: 118 of 120 candles came back at ×4.00.');
    expect(text('QID', 'data-bars-hint')).toBe('Looks like a 1-for-4 reverse split.');
    expect(text('ODD', 'data-bars-hold')).toBe('Since 2026-12-01: 9 of 10 candles came back at ×1.50.');
    expect(cell('ODD').querySelector('[data-bars-hint]')).toBeNull();
  });

  it('a held row with no figures shows the date alone and the button', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: null, differed: null, factorPpm: null })] };
    await render();
    expect(text('QID', 'data-bars-hold')).toBe('Since 2026-12-01.');
    expect(cell('QID').querySelector('[data-bars-hint]')).toBeNull();
    expect(cell('QID').querySelector('button')?.textContent).toBe('Start again');
  });

  it('a row that is not held, or is held but no longer collected, has no button and no hold line', async () => {
    status.json = {
      tickers: [
        row('AAA'),
        row('BBB', { state: 'not-collected', hold: { since: SINCE, compared: 1, differed: 1, factorPpm: 500_000 } }),
      ],
    };
    await render();
    for (const tk of ['AAA', 'BBB']) {
      expect(cell(tk).querySelector('button')).toBeNull();
      expect(cell(tk).querySelector('[data-bars-hold]')).toBeNull();
    }
  });

  it('the hold lines are worded in Korean', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 250_000 })] };
    await render('ko');
    expect(text('QID', 'data-bars-hold')).toBe('2026-12-01부터: 캔들 120개 중 118개가 ×0.25 가격으로 돌아왔습니다.');
    expect(text('QID', 'data-bars-hint')).toBe('4대 1 분할로 보입니다.');
    expect(cell('QID').querySelector('button')?.textContent).toBe('다시 시작');
  });

  it('a behind row says why; a row with no candle says the nothing-usable reason for nothing-new; why null shows no line', async () => {
    status.json = {
      tickers: [
        row('BEH', { state: 'behind', why: 'nothing-new' }),
        row('NOC', { state: 'no-candles', why: 'nothing-new', count30m: 0, oldest30m: null, newest30m: null }),
        row('UNK', { state: 'no-candles', why: 'unknown-symbol' }),
        row('REQ', { state: 'behind', why: 'request-failed' }),
        row('CAT', { state: 'behind', why: 'catching-up' }),
        row('NIL', { state: 'behind', why: null }),
      ],
    };
    await render();
    expect(text('BEH', 'data-bars-why')).toBe('The provider answers but has nothing new: the ticker may not be trading.');
    expect(text('NOC', 'data-bars-why')).toBe('The provider answers but has no candles the app can store. Markets outside the US are not supported yet.');
    expect(text('UNK', 'data-bars-why')).toBe('The provider does not know this symbol.');
    expect(text('REQ', 'data-bars-why')).toBe('The requests to the provider fail.');
    expect(text('CAT', 'data-bars-why')).toBe('Catching up by itself at one of the next runs.');
    expect(cell('NIL').querySelector('[data-bars-why]')).toBeNull();
  });

  it('a button opens the dialog with the ticker in its title and body; Cancel closes it and sends nothing', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    expect(dialog()).toBeNull();
    await click(button('Start again'));
    expect(dialog()?.textContent).toContain('Start QID again?');
    expect(dialog()?.textContent).toContain('This deletes every stored candle of QID');
    await click(button('Cancel'));
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('Escape cancels the dialog while idle and sends nothing', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    await click(button('Start again'));
    expect(dialog()).not.toBeNull();
    await escape();
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('Confirm posts once to the ticker\'s restart route, closes the dialog and reads the table again', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    await click(button('Start again'));
    status.json = { tickers: [row('QID', { count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'backfilling' })] };
    await click(button('Delete and start again'));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/price-bars/QID/restart']]);
    expect(dialog()).toBeNull();
    expect(cell('QID').textContent).toBe('Filling in history');
  });

  it('both buttons are off while the request runs', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    await click(button('Start again'));
    const gate = holdNext('POST', '/restart');
    await click(button('Delete and start again'));
    const confirmButton = dialog()!.querySelector('[data-bars-restart-confirm]') as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    expect((dialog()!.querySelector('[data-bars-restart-cancel]') as HTMLButtonElement).disabled).toBe(true);
    await escape();
    expect(dialog()).not.toBeNull();
    await click(confirmButton);
    await act(async () => gate.release());
    await flush();
    expect(calls).toHaveLength(1);
    expect(dialog()).toBeNull();
  });

  it('a restart that fails for any other reason shows the usual error in the dialog and keeps it open, with the buttons back', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    restart.status = 404;
    restart.json = { error: 'not-found' };
    await render();
    await click(button('Start again'));
    await click(button('Delete and start again'));
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('The request failed (not-found).');
    expect((button('Cancel') as HTMLButtonElement).disabled).toBe(false);
    expect((button('Delete and start again') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a row that is no longer stopped (409 not-held): the dialog says nothing was deleted, offers only Close, and the table is read again', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    restart.status = 409;
    restart.json = { error: 'not-held' };
    await render();
    await click(button('Start again'));
    status.json = { tickers: [row('QID')] };
    await click(button('Delete and start again'));
    expect(dialog()!.querySelector('[data-bars-restart-gone]')?.textContent).toBe('QID is no longer stopped; nothing was deleted.');
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent).filter((x) => x !== '✕')).toEqual(['Close']); // the dialog's own ✕ is the other way out
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/price-bars/QID/restart']]);
    expect(cell('QID').textContent).toBe('Up to date'); // the table was read again
    await click(button('Close'));
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('the dialog\'s body says what happens when the provider reports the split later', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    await click(button('Start again'));
    expect(dialog()?.textContent).toContain('Use it when the provider never reports the split. If the provider reports the split later, the candles fetched from now on are left as they are.');
  });

  it('the dialog is worded in Korean, the no-longer-stopped line included', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    restart.status = 409;
    restart.json = { error: 'not-held' };
    await render('ko');
    await click(button('다시 시작'));
    expect(dialog()?.textContent).toContain('가격 제공처가 나중에 분할을 보고하더라도, 지금부터 가져온 캔들은 그대로 둡니다.');
    await click(button('삭제하고 다시 시작'));
    expect(dialog()!.querySelector('[data-bars-restart-gone]')?.textContent).toBe('QID은(는) 더 이상 중단된 상태가 아닙니다. 삭제된 캔들은 없습니다.');
  });

  it('both languages have every new key with the same placeholders', () => {
    const keys = Object.keys(en).filter((k) => /^settings\.bars\.(hold|restart|why\.)/.test(k));
    expect(keys).toHaveLength(14);
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of keys) {
      expect(typeof (ko as Record<string, string>)[k]).toBe('string');
      expect(placeholders((ko as Record<string, string>)[k]!)).toEqual(placeholders((en as Record<string, string>)[k]!));
    }
  });
});
