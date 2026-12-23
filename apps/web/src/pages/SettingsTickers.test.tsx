// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { inputByTestId, setInputValue, textareaByTestId } from '../testing/dom';
import { splitBoard } from '../testing/splitCalendar';
import { accountsRoute } from '../testing/brokerAccounts';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SettingsPage } = await import('./Settings');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('SettingsPage: the extra tickers for price candles', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let put: Route;
  let getRoute: Route;
  let barsRoute: Route;
  const loaded = {
    visionBaseUrl: 'http://env-host/v1',
    visionModel: 'env-model',
    digestLang: 'en',
    visionTimeoutSec: 60,
    hasVisionApiKey: false,
    defaultCostPpm: 700,
    barTickers: ['TQQQ', 'SOXL', 'UPRO'],
    inEffect: {
      visionBaseUrl: { value: 'http://env-host/v1', source: 'settings' },
      visionModel: { value: 'env-model', source: 'settings' },
      visionApiKey: { source: 'none' },
      digestLang: { value: 'en', source: 'settings' },
    },
  };

  beforeEach(() => {
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    getRoute = { url: '/api/settings', json: loaded };
    barsRoute = { url: '/api/price-bars/status', json: { tickers: [] } };
    stub = installFetchStub([put, getRoute, barsRoute, { url: '/api/split-calendar', json: splitBoard() }, accountsRoute()]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async (section: 'vision' | 'market' = 'market') => {
    await act(async () => root.render(d(SettingsPage, { section })));
    await flush();
  };
  const save = async () => {
    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
  };

  it('shows the stored list joined by a comma and saves the text as typed', async () => {
    await render();
    const field = textareaByTestId('barTickers');
    expect(field.value).toBe('TQQQ, SOXL, UPRO');
    expect(container.textContent).toContain('Extra tickers for price candles');
    expect(container.textContent).toContain('Up to 20 tickers, separated by commas, spaces or line breaks. Tickers of active and paused runs are collected anyway.');

    await act(async () => setInputValue(field, 'tqqq, soxl upro'));
    getRoute.json = { ...loaded, barTickers: ['TQQQ', 'SOXL', 'UPRO'] };
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ barTickers: 'tqqq, soxl upro' });
    expect(textareaByTestId('barTickers').value).toBe('TQQQ, SOXL, UPRO');
    expect(container.textContent).toContain('Settings saved.');
  });

  it('is a textarea of two rows, and a paste with line breaks is sent with them', async () => {
    await render();
    const field = textareaByTestId('barTickers');
    expect(field.getAttribute('rows')).toBe('2');
    await act(async () => setInputValue(field, 'tqqq\nsoxl\nupro'));
    expect(textareaByTestId('barTickers').value).toBe('tqqq\nsoxl\nupro');
    getRoute.json = { ...loaded, barTickers: ['TQQQ', 'SOXL', 'UPRO'] };
    await save();
    expect(stub[0]!.body).toEqual({ barTickers: 'tqqq\nsoxl\nupro' });
  });

  it('the list a save stored is what the field shows next, and clearing it sends an empty text', async () => {
    await render();
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    getRoute.json = { ...loaded, barTickers: ['SPY'] };
    await save();
    expect(textareaByTestId('barTickers').value).toBe('SPY');
    await act(async () => setInputValue(textareaByTestId('barTickers'), ''));
    getRoute.json = { ...loaded, barTickers: [] };
    await save();
    expect(stub.map((c) => c.body)).toEqual([{ barTickers: 'spy' }, { barTickers: '' }]);
    expect(textareaByTestId('barTickers').value).toBe('');
  });

  it('is sent only when it changed, and not when put back', async () => {
    await render('vision');
    await act(async () => setInputValue(inputByTestId('visionModel'), 'other-model'));
    await save();
    expect(stub[0]!.body).toEqual({ visionModel: 'other-model' });
    stub.reset();
    await render('market');
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'AAA'));
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL, UPRO'));
    await save();
    expect(stub).toHaveLength(0);
  });

  it('a refused list is worded, keeps what was typed and does not reload the table', async () => {
    put.status = 400;
    put.json = { error: 'invalid barTickers' };
    await render();
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQ QQ$'));
    barsRoute.json = { tickers: [{ ticker: 'NEW', source: 'owner', count30m: 1, count1h: 0, oldest30m: null, newest30m: null, state: 'ok' }] };
    await save();
    expect(container.textContent).toContain('Use up to 20 tickers of 1 to 10 letters, digits, "." and "-", separated by commas.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(textareaByTestId('barTickers').value).toBe('TQ QQ$');
    expect(container.textContent).not.toContain('NEW');
  });

  it('the table loads with the page and again after a save', async () => {
    await render();
    expect(container.textContent).toContain('No ticker is collected yet.');
    barsRoute.json = { tickers: [{ ticker: 'SPY', source: 'owner', count30m: 12, count1h: 3, oldest30m: null, newest30m: null, state: 'backfilling' }] };
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    getRoute.json = { ...loaded, barTickers: ['SPY'] };
    await save();
    expect(container.textContent).toContain('SPY');
    expect(container.textContent).toContain('Filling in history');
    expect(container.textContent).not.toContain('No ticker is collected yet.');
  });

  it('a table that cannot be loaded shows an error note and the list still saves', async () => {
    barsRoute.status = 500;
    barsRoute.json = { error: 'boom' };
    await render();
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    await save();
    expect(stub[0]!.body).toEqual({ barTickers: 'spy' });
    expect(container.textContent).toContain('Settings saved.');
  });
});
