// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { elementByTestId, inputByTestId, setInputValue, textareaByTestId } from '../testing/dom';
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

const base = {
  visionBaseUrl: '',
  visionModel: 'my-model',
  digestLang: '',
  visionTimeoutSec: 60,
  hasVisionApiKey: false,
  defaultCostPpm: 700,
  barTickers: [],
  inEffect: {
    visionBaseUrl: { value: 'http://env-host/v1', source: 'env' },
    visionModel: { value: 'my-model', source: 'settings' },
    visionApiKey: { source: 'none' },
    digestLang: { value: 'en', source: 'env' },
  },
};

describe('SettingsPage: what is in effect', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let put: Route;
  let getRoute: Route;

  beforeEach(() => {
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    getRoute = { url: '/api/settings', json: base };
    stub = installFetchStub([put, getRoute, { url: '/api/price-bars/status', json: { tickers: [] } }, { url: '/api/split-calendar', json: splitBoard() }, accountsRoute()]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async (section: 'vision' | 'telegram' | 'market' = 'vision') => {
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
  const text = (id: string) => elementByTestId(id).textContent;
  const removeKeyButton = () => container.querySelector('[data-testid="removeVisionApiKey"]');

  it('shows the value and the source of each field', async () => {
    await render();
    expect(text('inUse-visionBaseUrl')).toBe('In use: http://env-host/v1 (env)');
    expect(text('inUse-visionModel')).toBe('In use: my-model (Settings)');
    expect(text('inUse-visionApiKey')).toBe('In use: not set');
    await render('telegram');
    expect(text('inUse-digestLang')).toBe('In use: English (env)');
  });

  it('shows the key by its source only', async () => {
    getRoute.json = { ...base, hasVisionApiKey: true, inEffect: { ...base.inEffect, visionApiKey: { source: 'settings' } } };
    await render();
    expect(text('inUse-visionApiKey')).toBe('In use: Settings');
  });

  it('shows an environment key by its source only', async () => {
    getRoute.json = { ...base, inEffect: { ...base.inEffect, visionApiKey: { source: 'env' } } };
    await render();
    expect(text('inUse-visionApiKey')).toBe('In use: env');
  });

  it('shows a field with no value anywhere as not set', async () => {
    getRoute.json = { ...base, inEffect: { ...base.inEffect, visionBaseUrl: { value: null, source: 'none' } } };
    await render();
    expect(text('inUse-visionBaseUrl')).toBe('In use: not set');
  });

  it('the fields hold the stored override and the environment value is the placeholder', async () => {
    await render();
    expect(inputByTestId('visionBaseUrl').value).toBe('');
    expect(inputByTestId('visionBaseUrl').placeholder).toBe('http://env-host/v1');
    expect(inputByTestId('visionModel').value).toBe('my-model');
  });

  it('clearing a stored field sends an empty text', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), ''));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionModel: '' });
  });

  it('the language field has a not set choice that sends an empty text', async () => {
    getRoute.json = { ...base, digestLang: 'ko', inEffect: { ...base.inEffect, digestLang: { value: 'ko', source: 'settings' } } };
    await render('telegram');
    const select = elementByTestId('digestLang') as HTMLSelectElement;
    expect(select.value).toBe('ko');
    expect([...select.options].map((o) => o.value)).toEqual(['', 'en', 'ko']);
    select.value = '';
    await act(async () => {
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await save();
    expect(stub[0]!.body).toEqual({ digestLang: '' });
  });

  const stored = { ...base, hasVisionApiKey: true, inEffect: { ...base.inEffect, visionApiKey: { source: 'settings' } } };
  const click = async (id: string) => {
    await act(async () => {
      elementByTestId(id).dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
    });
    await flush();
  };
  const puts = () => stub.filter((c) => c.method === 'PUT').map((c) => c.body);

  it('Remove saved key is not shown when the key is not stored', async () => {
    await render();
    expect(removeKeyButton()).toBeNull();
  });

  it('Remove saved key is not shown for a key that comes from the environment', async () => {
    getRoute.json = { ...base, inEffect: { ...base.inEffect, visionApiKey: { source: 'env' } } };
    await render();
    expect(removeKeyButton()).toBeNull();
  });

  it('the first click only asks; Cancel sends nothing', async () => {
    getRoute.json = stored;
    await render();
    expect(removeKeyButton()!.textContent).toBe('Remove saved key');
    await click('removeVisionApiKey');
    expect(container.textContent).toContain('Remove the saved key?');
    expect(puts()).toEqual([]);
    await click('cancelRemoveVisionApiKey');
    expect(container.textContent).not.toContain('Remove the saved key?');
    expect(puts()).toEqual([]);
    expect(removeKeyButton()).not.toBeNull();
  });

  it('the confirm sends null, says the key is removed and reads the settings again', async () => {
    getRoute.json = stored;
    await render();
    await click('removeVisionApiKey');
    getRoute.json = base;
    await click('confirmRemoveVisionApiKey');
    expect(puts()).toEqual([{ visionApiKey: null }]);
    expect(container.textContent).toContain('Saved key removed.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(removeKeyButton()).toBeNull();
    expect(text('inUse-visionApiKey')).toBe('In use: not set');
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

  it('the key removal stays busy and says nothing until the settings are read again', async () => {
    getRoute.json = { ...base, hasVisionApiKey: true, inEffect: { ...base.inEffect, visionApiKey: { source: 'settings' } } };
    await render();
    await click('removeVisionApiKey');
    const held = holdNext('GET', '/api/settings');
    await click('confirmRemoveVisionApiKey');
    const confirm = elementByTestId('confirmRemoveVisionApiKey') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent).toBe('…');
    expect(container.textContent).not.toContain('Saved key removed.');
    getRoute.json = base;
    await act(async () => held.release());
    await flush();
    expect(container.textContent).toContain('Saved key removed.');
    expect(removeKeyButton()).toBeNull();
  });

  it('a refused removal shows the error and keeps the question closed', async () => {
    getRoute.json = stored;
    put.status = 500;
    put.json = { error: 'boom' };
    await render();
    await click('removeVisionApiKey');
    await click('confirmRemoveVisionApiKey');
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.textContent).not.toContain('Saved key removed.');
  });

  it('Remove saved key stays enabled while another group has unsaved changes', async () => {
    getRoute.json = stored;
    await render('telegram');
    const select = elementByTestId('digestLang') as HTMLSelectElement;
    select.value = 'ko';
    await act(async () => {
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await render('market');
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ'));
    await render('vision');
    expect((removeKeyButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('Remove saved key is disabled while the form has unsaved changes', async () => {
    getRoute.json = stored;
    await render();
    expect((removeKeyButton() as HTMLButtonElement).disabled).toBe(false);
    await act(async () => setInputValue(inputByTestId('visionModel'), 'other'));
    expect((removeKeyButton() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => setInputValue(inputByTestId('visionModel'), 'my-model'));
    expect((removeKeyButton() as HTMLButtonElement).disabled).toBe(false);
    await act(async () => setInputValue(inputByTestId('visionApiKey'), 'k'));
    expect((removeKeyButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it('says what applies when and never mentions a restart', async () => {
    await render('telegram');
    expect(container.textContent).toContain('Applies to the next Telegram message.');
    expect(container.textContent).not.toContain('restart');
  });
});
