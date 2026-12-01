// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { Route } from '../testing/fetchStub';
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

describe('PriceBarsStatus: reasons and holds', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let status: Route;

  beforeEach(() => {
    status = { url: '/api/price-bars/status', json: { tickers: [] } };
    installFetchStub([status]);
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

  it('a held row shows the hold line with the New York date, the counts and the factor, and no split hint and no button', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 })] };
    await render();
    expect(text('QID', 'data-bars-hold')).toBe('Since 2026-12-01: 118 of 120 candles came back at ×0.50.');
    expect(cell('QID').querySelector('[data-bars-hint]')).toBeNull();
    expect(cell('QID').querySelector('button')).toBeNull();
  });

  it('a held row with no figures shows the date alone', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: null, differed: null, factorPpm: null })] };
    await render();
    expect(text('QID', 'data-bars-hold')).toBe('Since 2026-12-01.');
    expect(cell('QID').querySelector('button')).toBeNull();
  });

  it('a held row says what it waits for: nothing explains it, the calendar lists the split, the provider has not followed a recorded one', async () => {
    const hold = { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 };
    status.json = {
      tickers: [
        held('NON', hold),
        row('NUL', { state: 'terms-changed', explanation: null, hold }),
        row('CAL', { state: 'terms-changed', explanation: 'calendar', hold }),
        row('LAG', { state: 'terms-changed', explanation: 'lagging', hold }),
      ],
    };
    await render();
    const state = (ticker: string) => cell(ticker).firstChild?.textContent;
    expect(state('NON')).toBe('Stopped: needs your decision');
    expect(state('NUL')).toBe('Stopped: needs your decision');
    expect(state('CAL')).toBe('Stopped: waiting for the provider to report a split the calendar lists');
    expect(state('LAG')).toBe("Stopped: waiting for the provider's candles to follow a recorded split");
    for (const tk of ['NON', 'NUL', 'CAL', 'LAG']) {
      expect(text(tk, 'data-bars-hold')).toBe('Since 2026-12-01: 118 of 120 candles came back at ×0.50.');
      expect(cell(tk).querySelector('button')).toBeNull();
    }
  });

  it('the three held texts are worded in Korean', async () => {
    const hold = { since: SINCE, compared: 120, differed: 118, factorPpm: 500_000 };
    status.json = {
      tickers: [
        held('NON', hold),
        row('CAL', { state: 'terms-changed', explanation: 'calendar', hold }),
        row('LAG', { state: 'terms-changed', explanation: 'lagging', hold }),
      ],
    };
    await render('ko');
    const state = (ticker: string) => cell(ticker).firstChild?.textContent;
    expect(state('NON')).toBe('중단됨: 결정이 필요함');
    expect(state('CAL')).toBe('중단됨: 분할 일정에 올라 있는 분할을 가격 제공처가 보고하기를 기다리는 중');
    expect(state('LAG')).toBe('중단됨: 가격 제공처의 캔들이 기록된 분할을 따라오기를 기다리는 중');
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

  it('the hold line is worded in Korean', async () => {
    status.json = { tickers: [held('QID', { since: SINCE, compared: 120, differed: 118, factorPpm: 250_000 })] };
    await render('ko');
    expect(text('QID', 'data-bars-hold')).toBe('2026-12-01부터: 캔들 120개 중 118개가 ×0.25 가격으로 돌아왔습니다.');
    expect(cell('QID').querySelector('button')).toBeNull();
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

  it('both languages have every new key with the same placeholders', () => {
    const keys = Object.keys(en).filter((k) => /^settings\.bars\.(hold|restart|why\.|state\.terms-changed)/.test(k));
    expect(keys).toHaveLength(16);
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of keys) {
      expect(typeof (ko as Record<string, string>)[k]).toBe('string');
      expect(placeholders((ko as Record<string, string>)[k]!)).toEqual(placeholders((en as Record<string, string>)[k]!));
    }
  });
});
