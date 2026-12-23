// A failed GET /api/settings: what each section shows, and how moving to another section reads it again.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { Route } from '../testing/fetchStub';
import { alertText, byId, inputByTestId, setInputValue } from '../testing/dom';
import { notSeen, splitBoard, splitEntryRow } from '../testing/splitCalendar';
import { accountsRoute } from '../testing/brokerAccounts';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { App } = await import('../App');
const { DisplayZoneProvider } = await import('../displayZone');
const { setToken } = await import('../api');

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

const ROW = { ticker: 'QID', source: 'run', count30m: 5, count1h: 1, oldest30m: null, newest30m: null, state: 'ok', why: null, explanation: null, hold: null };

describe('Settings after a failed read', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let settings: Route;
  let put: Route;
  let reads: number;

  beforeEach(() => {
    reads = 0;
    settings = { url: '/api/settings', json: { error: 'boom' }, status: 500 };
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    installFetchStub([
      put,
      settings,
      { url: '/api/price-bars/status', json: { tickers: [ROW] } },
      { url: '/api/split-calendar', json: splitBoard({ decisions: [notSeen()], entries: [splitEntryRow('decision', { id: 8 })] }) },
      accountsRoute(),
    ]);
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && String(input).includes('/api/settings')) reads += 1;
      return inner(input, init);
    }) as typeof fetch;
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
  });

  const go = async (hash: string) => {
    await act(async () => {
      window.location.hash = hash;
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
  };
  const open = async (hash: string) => {
    window.location.hash = hash;
    await act(async () => root.render(d(DisplayZoneProvider, null, d(App))));
    await flush();
  };
  const has = (id: string) => byId(id) !== null;
  const recover = () => {
    settings.status = 200;
    settings.json = SETTINGS;
  };

  it('Market data shows the board, the candle table and the error in place of the extra tickers; Screenshot AI shows the error alone; Accounts works', async () => {
    await open('#/settings/market');
    expect([has('split-decisions'), has('split-calendar'), has('bars-QID'), has('barTickers')]).toEqual([true, true, true, false]);
    expect(alertText()).toBeTruthy();
    await go('#/settings/vision');
    expect([has('visionBaseUrl'), has('visionTimeoutSec')]).toEqual([false, false]);
    expect(alertText()).toBeTruthy();
    await go('#/settings/telegram');
    expect(has('digestLang')).toBe(false);
    await go('#/settings/accounts');
    expect(has('accounts-section')).toBe(true);
  });

  it('Market data shows a spinner in place of the extra tickers while the first read runs', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/api/settings') && (init?.method ?? 'GET') === 'GET' ? gate.then(() => inner(input, init)) : inner(input, init)) as typeof fetch;
    await open('#/settings/market');
    expect([has('split-decisions'), has('bars-QID'), has('barTickers'), alertText()]).toEqual([true, true, false, undefined]);
    recover();
    await act(async () => release());
    await flush();
    expect(has('barTickers')).toBe(true);
  });

  it('moving to another section reads the settings once, and the form comes back when the read answers', async () => {
    await open('#/settings/market');
    const first = reads;
    await go('#/settings/telegram');
    expect(reads).toBe(first + 1);
    await go('#/settings/vision');
    expect(reads).toBe(first + 2);
    expect(has('visionBaseUrl')).toBe(false);
    recover();
    await go('#/settings/market');
    expect(reads).toBe(first + 3);
    expect(has('barTickers')).toBe(true);
    expect(alertText()).toBeUndefined();
    await go('#/settings/telegram');
    expect(has('digestLang')).toBe(true);
    expect(reads).toBe(first + 3);
  });

  it('a section with no error reads nothing when it is left', async () => {
    recover();
    await open('#/settings/vision');
    const first = reads;
    await go('#/settings/telegram');
    await go('#/settings/market');
    expect(reads).toBe(first);
  });

  it('a draft typed before a failed re-read is still there after the settings come back', async () => {
    recover();
    await open('#/settings/vision');
    await act(async () => setInputValue(inputByTestId('visionModel'), 'typed-model'));
    await go('#/settings/telegram');
    const select = byId('digestLang') as HTMLSelectElement;
    await act(async () => {
      select.value = 'ko';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    settings.status = 500;
    settings.json = { error: 'boom' };
    await act(async () => (container.querySelector('[data-testid="settings-save-telegram"]') as HTMLButtonElement).click());
    await flush();
    expect(has('digestLang')).toBe(false);
    recover();
    await go('#/settings/vision');
    expect(inputByTestId('visionModel').value).toBe('typed-model');
    expect(has('settings-unsaved-vision')).toBe(true);
  });
});
