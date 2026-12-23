// The Settings page in sections: addresses, the menu, drafts kept across sections and one Save per group.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { byId, inputByTestId, setInputValue, textareaByTestId } from '../testing/dom';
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

describe('Settings sections', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let put: Route;

  beforeEach(() => {
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    calls = installFetchStub([
      put,
      { url: '/api/settings', json: SETTINGS },
      { url: '/api/price-bars/status', json: { tickers: [ROW] } },
      { url: '/api/split-calendar', json: splitBoard({ decisions: [notSeen()], entries: [splitEntryRow('decision', { id: 8 })] }) },
      accountsRoute(),
    ]);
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
  const menu = () => [...container.querySelectorAll('[data-testid="settings-menu"] a')];
  const button = (text: string) => [...container.querySelectorAll('main button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const press = async (text: string) => {
    await act(async () => button(text)!.click());
    await flush();
  };
  const has = (id: string) => byId(id) !== null;
  const type = async (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const setLang = async (value: string) => {
    const select = byId('digestLang') as HTMLSelectElement;
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };

  const present = (ids: string[]) => ids.filter(has);

  it('each address shows only its own controls', async () => {
    const all = ['visionBaseUrl', 'testVision', 'visionTimeoutSec', 'digestLang', 'split-calendar', 'barTickers', 'bars-QID', 'accounts-section'];
    const shown: Record<string, string[]> = {};
    await open('#/settings/vision');
    for (const section of ['vision', 'telegram', 'market', 'accounts']) {
      await go(`#/settings/${section}`);
      shown[section] = present(all);
    }
    expect(shown).toEqual({
      vision: ['visionBaseUrl', 'testVision', 'visionTimeoutSec'],
      telegram: ['digestLang'],
      market: ['split-calendar', 'barTickers', 'bars-QID'],
      accounts: ['accounts-section'],
    });
  });

  it('#/settings is Screenshot AI at its own address, and the menu links to the four sections', async () => {
    await open('#/settings');
    expect(window.location.hash).toBe('#/settings');
    expect(menu().map((a) => a.getAttribute('href'))).toEqual(['#/settings/vision', '#/settings/telegram', '#/settings/market', '#/settings/accounts']);
    expect(menu().map((a) => a.firstChild!.textContent)).toEqual(['Screenshot AI', 'Telegram', 'Market data', 'Accounts']);
    expect(menu().filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.firstChild!.textContent)).toEqual(['Screenshot AI']);
    expect(has('visionBaseUrl')).toBe(true);
    await go('#/settings/market');
    expect(menu().filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.firstChild!.textContent)).toEqual(['Market data']);
  });

  it('typed values survive a trip to another section, and the menu marks the section with unsaved changes', async () => {
    await open('#/settings/vision');
    expect(has('settings-unsaved-vision')).toBe(false);
    await type('visionModel', 'typed-model');
    await type('visionApiKey', 'sk-typed');
    await go('#/settings/telegram');
    expect(byId('settings-unsaved-vision')?.textContent).toBe('Unsaved changes');
    expect(menu()[0]!.contains(byId('settings-unsaved-vision'))).toBe(true);
    expect(has('settings-unsaved-telegram')).toBe(false);
    await go('#/settings/vision');
    expect(inputByTestId('visionModel').value).toBe('typed-model');
    expect(inputByTestId('visionApiKey').value).toBe('sk-typed');
  });

  it('the extra tickers mark Market data in the menu', async () => {
    await open('#/settings/market');
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL'));
    expect(menu()[2]!.contains(byId('settings-unsaved-market'))).toBe(true);
  });

  it('saving Telegram sends the language only, and the model typed on Screenshot AI is still there', async () => {
    await open('#/settings/vision');
    await type('visionModel', 'typed-model');
    await go('#/settings/telegram');
    await setLang('ko');
    await press('Save settings');
    expect(calls.map((c) => c.body)).toEqual([{ digestLang: 'ko' }]);
    await go('#/settings/vision');
    expect(inputByTestId('visionModel').value).toBe('typed-model');
    expect(has('settings-unsaved-vision')).toBe(true);
  });

  it('Discard puts back the saved values, hides "Unsaved changes" and sends nothing', async () => {
    await open('#/settings/vision');
    expect(container.textContent).not.toContain('Unsaved changes');
    await type('visionModel', 'typed-model');
    expect(container.textContent).toContain('Unsaved changes');
    await press('Discard');
    expect(inputByTestId('visionModel').value).toBe('env-model');
    expect(container.textContent).not.toContain('Unsaved changes');
    expect(calls).toHaveLength(0);
  });

  it('with nothing changed Save and Discard are off, and a form submit sends nothing and says nothing', async () => {
    await open('#/settings/vision');
    expect([button('Save settings')!.disabled, button('Discard')!.disabled]).toEqual([true, true]);
    await act(async () => {
      container.querySelector('main form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(calls).toHaveLength(0);
    expect(container.textContent).not.toContain('Settings saved.');
  });

  it('"Settings saved." is gone after leaving the section and coming back', async () => {
    await open('#/settings/telegram');
    await setLang('ko');
    await press('Save settings');
    expect(container.textContent).toContain('Settings saved.');
    await go('#/settings/market');
    await go('#/settings/telegram');
    expect(container.textContent).not.toContain('Settings saved.');
  });

  it('the saved notice sits in a status region that is on the page before the save and takes no room while empty', async () => {
    await open('#/settings/telegram');
    const region = byId('settings-status-telegram')!;
    expect(region.getAttribute('role')).toBe('status');
    expect([region.textContent, region.className]).toEqual(['', '']);
    await setLang('ko');
    await press('Save settings');
    expect(byId('settings-status-telegram')).toBe(region);
    expect(region.textContent).toBe('Settings saved.');
    await go('#/settings/market');
    await go('#/settings/telegram');
    const again = byId('settings-status-telegram')!;
    expect([again.textContent, again.className]).toEqual(['', '']);
  });

  it('a value typed while the save runs shows "Unsaved changes" and not "Settings saved."', async () => {
    await open('#/settings/telegram');
    await setLang('ko');
    const held = holdNext('GET', '/api/settings');
    await press('Save settings');
    await setLang('');
    await act(async () => held.release());
    await flush();
    expect(calls.map((c) => c.body)).toEqual([{ digestLang: 'ko' }]);
    expect(container.textContent).toContain('Unsaved changes');
    expect(container.textContent).not.toContain('Settings saved.');
  });

  it('Market data lists the decisions, the split calendar, the extra tickers and the candle table in this order', async () => {
    await open('#/settings/market');
    const order = ['[data-testid="split-decisions"]', '[data-testid="split-calendar"]', '[data-testid="barTickers"]', '[data-testid="bars-QID"]'];
    const nodes = order.map((s) => container.querySelector(s));
    expect(nodes.map((n) => n !== null)).toEqual([true, true, true, true]);
    for (let i = 1; i < nodes.length; i += 1) {
      expect(nodes[i - 1]!.compareDocumentPosition(nodes[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
