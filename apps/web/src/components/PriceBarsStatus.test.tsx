// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { Route } from '../testing/fetchStub';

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
  ticker, source: 'run', count30m: 1234, count1h: 56, oldest30m: '2026-10-05T13:30:00.000Z', newest30m: '2026-11-09T20:00:00.000Z', state: 'ok', ...over,
});

describe('PriceBarsStatus', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let route: Route;

  beforeEach(() => {
    route = { url: '/api/price-bars/status', json: { tickers: [] } };
    installFetchStub([route]);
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
  const cells = (ticker: string) => [...container.querySelectorAll(`[data-testid="bars-${ticker}"] td`)].map((td) => td.textContent);

  it('has a heading, so that the table does not read as part of the form', async () => {
    route.json = { tickers: [row('AAA')] };
    await render();
    expect(container.querySelector('h2')?.textContent).toBe('Price candles');
  });

  it('says that nothing is collected yet when the list is empty', async () => {
    await render();
    expect(container.textContent).toContain('No ticker is collected yet.');
    expect(container.querySelector('table')).toBeNull();
  });

  it('renders one row per ticker with its source, plain integer counts, its times and its state', async () => {
    route.json = {
      tickers: [
        row('AAA'),
        row('BBB', { source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'backfilling' }),
        row('CCC', { source: 'owner', state: 'behind' }),
        row('DDD', { state: 'terms-changed' }),
      ],
    };
    await render();
    const heads = [...container.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Ticker', 'Source', '30-minute candles', '1-hour candles', 'Oldest (New York)', 'Newest (New York)', 'State']);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);

    const aaa = cells('AAA');
    expect([aaa[0], aaa[1], aaa[2], aaa[3], aaa[6]]).toEqual(['AAA', 'Run', '1234', '56', 'Up to date']);
    expect([aaa[4], aaa[5]]).toEqual(['2026-10-05 09:30', '2026-11-09 15:00']);
    expect(cells('BBB')).toEqual(['BBB', 'Listed', '0', '0', '—', '—', 'Filling in history']);
    expect(cells('CCC')[6]).toBe('Behind');
    expect(cells('DDD')[6]).toBe('Stopped: prices changed like a split');
  });

  it('is worded in Korean when the language is Korean', async () => {
    route.json = { tickers: [row('AAA', { source: 'owner', state: 'behind' })] };
    await render('ko');
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['티커', '출처', '30분 캔들', '1시간 캔들', '가장 오래된 (뉴욕)', '가장 최근 (뉴욕)', '상태']);
    const c = cells('AAA');
    expect([c[1], c[6]]).toEqual(['등록', '뒤처짐']);
  });

  it('shows an error note when the status cannot be loaded', async () => {
    route.status = 500;
    route.json = { error: 'boom' };
    await render();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.querySelector('table')).toBeNull();
  });

  it('a 200 that is not a status shows an error note too', async () => {
    route.json = { nothing: true };
    await render();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
  });
});
