// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { Route } from '../testing/fetchStub';
import { flush } from '../testing/flush';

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
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async () => {
    await act(async () => root.render(d(LangProvider, null, d(PriceBarsStatus))));
    await flush();
  };
  const cells = (ticker: string) => [...container.querySelectorAll(`[data-testid="bars-${ticker}"] td`)].map((td) => td.textContent);

  it('says that nothing is collected yet when the list is empty', async () => {
    await render();
    expect(container.textContent).toContain('No ticker is collected yet.');
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('[data-bars-note]')?.textContent).toBe('A ticker appears here after the next run (every 30 minutes on trading days, 04:33 to 21:03 New York).');
  });

  it('a failing row reads "Fetches failing" with "The requests to the provider fail."', async () => {
    route.json = { tickers: [row('AAA', { state: 'failing', why: 'request-failed' }), row('BBB', { state: 'failing', why: null })] };
    await render();
    expect(cells('AAA')[6]).toBe('Fetches failingThe requests to the provider fail.');
    expect(container.querySelector('[data-testid="bars-AAA"] [data-bars-why]')?.textContent).toBe('The requests to the provider fail.');
    expect(cells('BBB')[6]).toBe('Fetches failing');
  });

  it('renders one row per ticker under a heading, with its source, plain integer counts, its times and its state, and the note under the table', async () => {
    route.json = {
      tickers: [
        row('AAA'),
        row('BBB', { source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'backfilling' }),
        row('CCC', { source: 'owner', state: 'behind' }),
        row('DDD', { source: 'sim', state: 'terms-changed' }),
        row('EEE', { source: 'owner', count30m: 0, count1h: 0, oldest30m: null, newest30m: null, state: 'no-candles' }),
        row('FFF', { state: 'not-collected' }),
      ],
    };
    await render();
    expect(container.querySelector('h2')?.textContent).toBe('Price candles');
    const heads = [...container.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Ticker', 'Source', '30-minute candles', '1-hour candles', 'Oldest (New York)', 'Newest (New York)', 'State']);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(6);

    const aaa = cells('AAA');
    expect([aaa[0], aaa[1], aaa[2], aaa[3], aaa[6]]).toEqual(['AAA', 'Run', '1234', '56', 'Up to date']);
    expect([aaa[4], aaa[5]]).toEqual(['2026-10-05 09:30 ET', '2026-11-09 15:00 ET']);
    expect(cells('BBB')).toEqual(['BBB', 'Listed', '0', '0', '—', '—', 'Filling in history']);
    expect(cells('CCC')[6]).toBe('Behind');
    expect(cells('DDD')[6]).toBe('Stopped: needs your decision');
    expect(cells('DDD')[1]).toBe('Simulation');
    expect(cells('EEE')[6]).toBe('Nothing fetched yet');
    expect(cells('FFF')[6]).toBe('No longer collected');

    const note = container.querySelector('[data-bars-note]');
    expect(note?.textContent).toBe('A ticker appears here after the next run (every 30 minutes on trading days, 04:33 to 21:03 New York).');
    expect(container.querySelector('table')!.compareDocumentPosition(note!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a row with removeOn shows "Will be removed on 2027-03-08" under its state; a row without shows no such line', async () => {
    route.json = { tickers: [row('AAA', { removeOn: '2027-03-08' }), row('BBB', { removeOn: null }), row('CCC', { state: 'behind', why: 'request-failed', removeOn: '2027-03-08' })] };
    await render();
    const line = (ticker: string) => container.querySelector(`[data-testid="bars-${ticker}"] [data-bars-remove-on]`)?.textContent;
    expect(line('AAA')).toBe('Will be removed on 2027-03-08');
    expect(cells('AAA')[6]).toBe('Up to dateWill be removed on 2027-03-08');
    expect(line('BBB')).toBeUndefined();
    expect(line('CCC')).toBe('Will be removed on 2027-03-08');
  });

  it.each([
    ['a failed request', 500, { error: 'boom' }],
    ['a 200 that is not a status', 200, { nothing: true }],
  ])('shows an error note and no table for %s', async (_name, status, json) => {
    route.status = status;
    route.json = json;
    await render();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.querySelector('table')).toBeNull();
  });
});
