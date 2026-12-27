// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { elementByTestId, inputByTestId, setInputValue, textareaByTestId } from '../testing/dom';
import { splitBoard } from '../testing/splitCalendar';
import { accountsRoute } from '../testing/brokerAccounts';
import { flush } from '../testing/flush';
import { holdNext } from '../testing/holdFetch';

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

function selectByTestId(id: string): HTMLSelectElement {
  const el = elementByTestId(id);
  if (!(el instanceof HTMLSelectElement)) throw new Error(`[${id}] is not a select`);
  return el;
}

function setSelectValue(el: HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

type Section = 'vision' | 'telegram' | 'market';
type Edit = { name: string; section: Section; stored?: object; edit: () => void; body: object };
const type = (id: string, value: string) => () => setInputValue(inputByTestId(id), value);
const EDITS: Edit[] = [
  { name: 'a changed time limit', section: 'vision', edit: type('visionTimeoutSec', '90'), body: { visionTimeoutSec: 90 } },
  { name: 'only the model', section: 'vision', edit: type('visionModel', 'other-model'), body: { visionModel: 'other-model' } },
  { name: 'a cleared model, as an empty text', section: 'vision', edit: type('visionModel', ''), body: { visionModel: '' } },
  { name: 'only a typed key', section: 'vision', edit: type('visionApiKey', 'k-123'), body: { visionApiKey: 'k-123' } },
  { name: 'only the message language', section: 'telegram', edit: () => setSelectValue(selectByTestId('digestLang'), 'ko'), body: { digestLang: 'ko' } },
  {
    name: 'the language put back to not set, as an empty text',
    section: 'telegram',
    stored: { digestLang: 'ko' },
    edit: () => setSelectValue(selectByTestId('digestLang'), ''),
    body: { digestLang: '' },
  },
  {
    name: 'the ticker list as typed, spaces and line breaks included',
    section: 'market',
    edit: () => setInputValue(textareaByTestId('barTickers'), 'tqqq, soxl upro\nspy'),
    body: { barTickers: 'tqqq, soxl upro\nspy' },
  },
];

describe('SettingsPage', () => {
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

  const render = async (section: Section = 'vision') => {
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

  it('the fields hold the stored values, the environment value is the placeholder, and each says what it takes', async () => {
    const fromEnv = { value: 'http://env-host/v1', source: 'env' };
    getRoute.json = { ...loaded, visionBaseUrl: '', digestLang: 'ko', inEffect: { ...loaded.inEffect, visionBaseUrl: fromEnv } };
    await render();
    const field = inputByTestId('visionTimeoutSec');
    expect(field.value).toBe('60');
    expect([field.type, field.min, field.max, field.step]).toEqual(['number', '5', '240', '1']);
    expect(container.textContent).toContain('Vision read time limit (seconds)');
    expect(container.textContent).toContain('5 to 240. Applies to the next screenshot, on the web and on Telegram.');
    expect(inputByTestId('visionBaseUrl').value).toBe('');
    expect(inputByTestId('visionBaseUrl').placeholder).toBe('http://env-host/v1');
    expect(inputByTestId('visionModel').value).toBe('env-model');

    await render('telegram');
    expect(selectByTestId('digestLang').value).toBe('ko');
    expect([...selectByTestId('digestLang').options].map((o) => o.value)).toEqual(['', 'en', 'ko']);
    expect(container.textContent).toContain('Applies to the next Telegram message.');

    await render('market');
    expect(textareaByTestId('barTickers').value).toBe('TQQQ, SOXL, UPRO');
    expect(container.textContent).toContain('Extra tickers for price candles');
    expect(container.textContent).toContain('Up to 20 tickers, separated by commas, spaces or line breaks. Tickers of active and paused runs are collected anyway.');
  });

  for (const c of EDITS) {
    it(`a save sends what was changed and nothing else: ${c.name}`, async () => {
      getRoute.json = { ...loaded, ...c.stored };
      await render(c.section);
      await act(async () => c.edit());
      await save();
      expect(stub).toHaveLength(1);
      expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
      expect(stub[0]!.body).toEqual(c.body);
      expect(container.textContent).toContain('Settings saved.');
    });
  }

  it('after a save a field shows what was stored, and that is the new baseline', async () => {
    await render('market');
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    getRoute.json = { ...loaded, barTickers: ['SPY'] };
    await save();
    expect(textareaByTestId('barTickers').value).toBe('SPY');
    await save();
    expect(stub).toHaveLength(1);
    await act(async () => setInputValue(textareaByTestId('barTickers'), ''));
    getRoute.json = { ...loaded, barTickers: [] };
    await save();
    expect(stub.map((c) => c.body)).toEqual([{ barTickers: 'spy' }, { barTickers: '' }]);
    expect(textareaByTestId('barTickers').value).toBe('');
  });

  it('Save stays busy and says nothing until the settings are read again', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    const held = holdNext('GET', '/api/settings');
    await save();
    const submit = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(stub).toHaveLength(1);
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe('…');
    expect(container.textContent).not.toContain('Settings saved.');
    await act(async () => held.release());
    await flush();
    // nothing is left to save, so Save is off again, and no longer busy
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe('Save settings');
    expect(container.textContent).toContain('Settings saved.');
  });

  it('leaves validation to the app: an out-of-range value is sent as typed, and the refusal keeps it on screen', async () => {
    put.status = 400;
    put.json = { error: 'invalid visionTimeoutSec' };
    await render();
    expect(container.querySelector('form')!.noValidate).toBe(true);
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '3'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 3 });
    expect(container.textContent).toContain('Enter a whole number of seconds from 5 to 240.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(inputByTestId('visionTimeoutSec').value).toBe('3');
  });

  it('a refused ticker list is worded, keeps what was typed and does not reload the table', async () => {
    put.status = 400;
    put.json = { error: 'invalid barTickers' };
    await render('market');
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQ QQ$'));
    barsRoute.json = { tickers: [{ ticker: 'NEW', source: 'owner', count30m: 1, count1h: 0, oldest30m: null, newest30m: null, state: 'ok' }] };
    await save();
    expect(container.textContent).toContain('Use up to 20 tickers of 1 to 10 letters, digits, "." and "-", separated by commas.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(textareaByTestId('barTickers').value).toBe('TQ QQ$');
    expect(container.textContent).not.toContain('NEW');
  });

  it('the candle table loads with the page and again after a save', async () => {
    await render('market');
    expect(container.textContent).toContain('No ticker is collected yet.');
    barsRoute.json = { tickers: [{ ticker: 'SPY', source: 'owner', count30m: 12, count1h: 3, oldest30m: null, newest30m: null, state: 'backfilling' }] };
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    getRoute.json = { ...loaded, barTickers: ['SPY'] };
    await save();
    expect(container.textContent).toContain('SPY');
    expect(container.textContent).toContain('Filling in history');
    expect(container.textContent).not.toContain('No ticker is collected yet.');
  });

  it('a candle table that cannot be loaded shows an error note and the list still saves', async () => {
    barsRoute.status = 500;
    barsRoute.json = { error: 'boom' };
    await render('market');
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
    await save();
    expect(stub[0]!.body).toEqual({ barTickers: 'spy' });
    expect(container.textContent).toContain('Settings saved.');
  });
});
