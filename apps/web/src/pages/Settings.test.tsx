// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { elementByTestId, inputByTestId, setInputValue } from '../testing/dom';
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

function selectByTestId(id: string): HTMLSelectElement {
  const el = elementByTestId(id);
  if (!(el instanceof HTMLSelectElement)) throw new Error(`[${id}] is not a select`);
  return el;
}

function setSelectValue(el: HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('SettingsPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let put: Route;
  let getRoute: Route;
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
    const barsRoute = { url: '/api/price-bars/status', json: { tickers: [] } };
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

  const render = async (section: 'vision' | 'telegram' = 'vision') => {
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

  it('shows the stored time limit and saves a changed one', async () => {
    await render();
    const field = inputByTestId('visionTimeoutSec');
    expect(field.value).toBe('60');
    expect([field.type, field.min, field.max, field.step]).toEqual(['number', '5', '240', '1']);
    expect(container.textContent).toContain('Vision read time limit (seconds)');
    expect(container.textContent).toContain('5 to 240. Applies to the next screenshot, on the web and on Telegram.');

    await act(async () => setInputValue(field, '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
    expect(container.textContent).toContain('Settings saved.');
  });

  it('changing only the time limit sends only the time limit', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
  });

  it('changing only the model sends only the model', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'other-model'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionModel: 'other-model' });
  });

  it('changing only the message language sends only the language', async () => {
    await render('telegram');
    await act(async () => setSelectValue(selectByTestId('digestLang'), 'ko'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ digestLang: 'ko' });
  });

  it('typing only a key sends only the key', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionApiKey'), 'k-123'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionApiKey: 'k-123' });
  });

  it('saving with nothing changed sends no request and says nothing', async () => {
    await render();
    await save();
    expect(stub).toHaveLength(0);
    expect(container.textContent).not.toContain('Settings saved.');
  });

  it('a field changed and then put back is not sent', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'x'));
    await act(async () => setInputValue(inputByTestId('visionModel'), 'env-model'));
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
  });

  it('after a save the new values are the baseline', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    getRoute.json = { ...loaded, visionTimeoutSec: 90 };
    await save();
    expect(stub).toHaveLength(1);
    expect(inputByTestId('visionTimeoutSec').value).toBe('90');
    await save();
    expect(stub).toHaveLength(1);
  });

  it('leaves validation to the app: the form is noValidate and an out-of-range value is sent as typed', async () => {
    await render();
    expect(container.querySelector('form')!.noValidate).toBe(true);
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '3'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 3 });
  });

  it('a refused value shows the range message and keeps what was typed', async () => {
    put.status = 400;
    put.json = { error: 'invalid visionTimeoutSec' };
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '3'));
    await save();
    expect(container.textContent).toContain('Enter a whole number of seconds from 5 to 240.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(inputByTestId('visionTimeoutSec').value).toBe('3');
    expect(elementByTestId('visionTimeoutSec')).toBeTruthy();
  });
});
