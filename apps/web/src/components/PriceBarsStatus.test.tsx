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
  ticker, source: 'run', count30m: 1234, count1h: 56, oldest30m: '2026-10-05T13:30:00.000Z', newest30m: '2026-11-09T20:00:00.000Z', state: 'ok', why: null, hold: null, ...over,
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
    expect(container.querySelector('[data-bars-note]')?.textContent).toBe('A ticker appears here after the next run (every 30 minutes on trading days, 04:33 to 21:03 New York).');
  });

  it('says under the table that a saved ticker appears after the next run', async () => {
    route.json = { tickers: [row('AAA')] };
    await render();
    const note = container.querySelector('[data-bars-note]');
    expect(note?.textContent).toBe('A ticker appears here after the next run (every 30 minutes on trading days, 04:33 to 21:03 New York).');
    expect(container.querySelector('table')!.compareDocumentPosition(note!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the two states of a ticker that has no candle or is no longer collected', async () => {
    route.json = {
      tickers: [
        row('AAA', { source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'no-candles' }),
        row('BBB', { state: 'not-collected' }),
      ],
    };
    await render();
    expect(cells('AAA')[6]).toBe('Nothing fetched yet');
    expect(cells('BBB')[6]).toBe('No longer collected');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('ko');
    expect(cells('AAA')[6]).toBe('아직 가져온 캔들 없음');
    expect(cells('BBB')[6]).toBe('더 이상 수집하지 않음');
    expect(container.querySelector('[data-bars-note]')?.textContent).toBe('티커는 다음 실행 뒤에 여기에 나타납니다 (거래일 30분마다, 뉴욕 시간 04:33부터 21:03까지).');
  });

  it('a failing row reads "Fetches failing" with "The requests to the provider fail."', async () => {
    route.json = { tickers: [row('AAA', { state: 'failing', why: 'request-failed' }), row('BBB', { state: 'failing', why: null })] };
    await render();
    expect(cells('AAA')[6]).toBe('Fetches failingThe requests to the provider fail.');
    expect(container.querySelector('[data-testid="bars-AAA"] [data-bars-why]')?.textContent).toBe('The requests to the provider fail.');
    expect(cells('BBB')[6]).toBe('Fetches failing');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('ko');
    expect(cells('AAA')[6]).toBe('가져오기 실패 중가격 제공처에 대한 요청이 실패하고 있습니다.');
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
    expect([aaa[4], aaa[5]]).toEqual(['2026-10-05 09:30 ET', '2026-11-09 15:00 ET']);
    expect(cells('BBB')).toEqual(['BBB', 'Listed', '0', '0', '—', '—', 'Filling in history']);
    expect(cells('CCC')[6]).toBe('Behind');
    expect(cells('DDD')[6]).toBe('Stopped: needs your decision');
  });

  it('a sim ticker shows "Simulation" as its source', async () => {
    route.json = { tickers: [row('SIM', { source: 'sim' })] };
    await render();
    expect(cells('SIM')[1]).toBe('Simulation');
  });

  it('a row with removeOn shows "Will be removed on 2027-03-08" under its state; a row without shows no such line', async () => {
    route.json = { tickers: [row('AAA', { removeOn: '2027-03-08' }), row('BBB', { removeOn: null }), row('CCC', { state: 'behind', why: 'request-failed', removeOn: '2027-03-08' })] };
    await render();
    const line = (ticker: string) => container.querySelector(`[data-testid="bars-${ticker}"] [data-bars-remove-on]`)?.textContent;
    expect(line('AAA')).toBe('Will be removed on 2027-03-08');
    expect(cells('AAA')[6]).toBe('Up to dateWill be removed on 2027-03-08');
    expect(line('BBB')).toBeUndefined();
    expect(line('CCC')).toBe('Will be removed on 2027-03-08');
    await act(async () => root.unmount());
    root = createRoot(container);
    await render('ko');
    expect(line('AAA')).toBe('2027-03-08에 삭제됩니다');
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
