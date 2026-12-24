// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { byId, elementByTestId, inputByTestId, setInputValue } from '../testing/dom';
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

describe('SettingsPage: Find models', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let models: Route;
  let settings: Route;
  const loaded = {
    visionBaseUrl: 'http://stored/v1',
    visionModel: 'stored-model',
    digestLang: 'en',
    visionTimeoutSec: 60,
    hasVisionApiKey: true,
    defaultCostPpm: 700,
    barTickers: [],
    inEffect: {
      visionBaseUrl: { value: 'http://stored/v1', source: 'settings' },
      visionModel: { value: 'stored-model', source: 'settings' },
      visionApiKey: { source: 'settings' },
      digestLang: { value: 'en', source: 'settings' },
    },
  };

  beforeEach(() => {
    models = { method: 'POST', url: '/api/settings/vision-models', json: { ok: true, models: ['alpha', 'stored-model'] } };
    settings = { url: '/api/settings', json: loaded };
    stub = installFetchStub([
      models,
      { method: 'PUT', url: '/api/settings', json: { ok: true } },
      settings,
      { url: '/api/price-bars/status', json: { tickers: [] } },
      { url: '/api/split-calendar', json: splitBoard() },
      accountsRoute(),
    ]);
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
    await act(async () => root.render(d(SettingsPage, { section: 'vision' })));
    await flush();
  };
  const button = () => elementByTestId('findModels') as HTMLButtonElement;
  const find = async () => {
    await act(async () => {
      button().click();
    });
    await flush();
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const list = () => byId('modelList');
  const names = () => [...(list()?.querySelectorAll('button') ?? [])];
  const nameButton = (name: string) => names().find((b) => b.textContent?.startsWith(name))!;
  const result = () => byId('modelsResult')?.textContent ?? null;
  const asks = () => stub.filter((c) => c.url === '/api/settings/vision-models');
  const puts = () => stub.filter((c) => c.method === 'PUT');

  /** Holds every model request until the returned releases are called. */
  const holdModels = () => {
    const releases: Array<(body: unknown) => void> = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/vision-models')
        ? new Promise<Response>((res) => {
            releases.push((body) => res(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })));
          })
        : inner(input, init)) as typeof fetch;
    return releases;
  };

  it('asks nothing and shows no list until the button is pressed', async () => {
    await render();
    expect(button().textContent).toBe('Find models');
    expect(asks()).toEqual([]);
    expect(list()).toBeNull();
    expect(result()).toBeNull();
    await find();
    expect(asks()).toHaveLength(1);
    expect(list()!.tagName).toBe('UL');
    expect(list()!.getAttribute('aria-label')).toBe('Models on this server');
    expect(names().map((b) => b.type)).toEqual(['button', 'button']);
  });

  it('the input is labelled exactly "Vision model"', async () => {
    await render();
    await find();
    const labels = [...(inputByTestId('visionModel').labels ?? [])];
    expect(labels.map((l) => l.textContent)).toEqual(['Vision model']);
  });

  it('sends only a typed URL and key that differ from the saved ones, never the model', async () => {
    await render();
    await type('visionModel', 'typed-model');
    await find();
    expect(asks()[0]).toMatchObject({ method: 'POST', body: {} });
    await type('visionBaseUrl', 'http://typed/v1');
    await type('visionApiKey', 'sk-typed');
    await find();
    expect(asks()[1]!.body).toEqual({ visionBaseUrl: 'http://typed/v1', visionApiKey: 'sk-typed' });
    await type('visionBaseUrl', 'http://stored/v1');
    await type('visionApiKey', '');
    await find();
    expect(asks()[2]!.body).toEqual({});
  });

  it('a click on a name fills the field, closes the list and saves nothing until Save', async () => {
    await render();
    await find();
    await act(async () => nameButton('alpha').click());
    await flush();
    expect(inputByTestId('visionModel').value).toBe('alpha');
    expect(document.activeElement).toBe(inputByTestId('visionModel'));
    expect(list()).toBeNull();
    expect(container.textContent).toContain('Unsaved changes');
    expect(puts()).toEqual([]);
    const save = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Save settings')!;
    await act(async () => save.click());
    await flush();
    expect(puts().map((c) => c.body)).toEqual([{ visionModel: 'alpha' }]);
  });

  it('marks the name that is in the field', async () => {
    await render();
    await find();
    const current = () => names().filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.textContent);
    expect(current()).toEqual(['stored-model✓']);
    await type('visionModel', 'alpha');
    expect(current()).toEqual(['alpha✓']);
  });

  const failures: Array<[string, unknown, string]> = [
    ['http', { ok: false, reason: 'http', detail: 'http 401: bad key' }, 'The vision service did not accept the request.\nOriginal error: http 401: bad key'],
    ['incompatible', { ok: false, reason: 'incompatible', detail: 'response body not json' }, 'The vision service answered, but not as an OpenAI-compatible API.\nOriginal error: response body not json'],
    ['no-list', { ok: false, reason: 'no-list', detail: 'http 404' }, 'No model list was found at this address. Check the base URL, or type the model name.\nOriginal error: http 404'],
    ['timeout', { ok: false, reason: 'timeout', detail: 'vision timed out' }, 'The vision service did not answer within the time limit.'],
    ['not-configured', { ok: false, reason: 'not-configured' }, 'Enter a base URL first.'],
    ['an empty list', { ok: true, models: [] }, 'The server lists no models. Type the model name.'],
  ];
  for (const [name, answer, text] of failures) {
    it(`${name}: says what happened and leaves the field`, async () => {
      models.json = answer;
      await render();
      await find();
      expect(result()).toBe(text);
      expect(list()).toBeNull();
      expect(inputByTestId('visionModel').value).toBe('stored-model');
    });
  }

  it('an empty list is announced from a status region that was there before', async () => {
    await render();
    const region = byId('findModels')!.parentElement!.parentElement!.querySelector('[role="status"]');
    expect(region?.textContent).toBe('');
    models.json = { ok: true, models: [] };
    await find();
    expect(region?.textContent).toBe('The server lists no models. Type the model name.');
  });

  it('a failed request to the app is worded and shows no list', async () => {
    models.status = 500;
    models.json = { error: 'internal' };
    await render();
    await find();
    expect(result()).toBe('The server had a problem (internal). Try again; if it keeps failing, check the server log.');
    expect(list()).toBeNull();
  });

  it('changing the URL or the key clears the list; changing the model does not', async () => {
    await render();
    await find();
    await type('visionModel', 'other');
    expect(list()).not.toBeNull();
    await type('visionBaseUrl', 'http://typed/v1');
    expect(list()).toBeNull();
    await find();
    await type('visionApiKey', 'sk-typed');
    expect(list()).toBeNull();
    models.json = { ok: false, reason: 'not-configured' };
    await find();
    await type('visionApiKey', '');
    expect(result()).toBeNull();
  });

  it('drops an answer to values since edited, and takes the next one', async () => {
    await render();
    const releases = holdModels();
    await act(async () => button().click());
    await type('visionBaseUrl', 'http://typed/v1');
    await act(async () => releases[0]!({ ok: true, models: ['old'] }));
    await flush();
    expect(list()).toBeNull();
    expect(button().disabled).toBe(false);
    await act(async () => button().click());
    await act(async () => releases[1]!({ ok: true, models: ['new'] }));
    await flush();
    expect(names().map((b) => b.textContent)).toEqual(['new']);
  });

  it('an edited URL can be asked at once, and the old request ending does not touch the new one', async () => {
    await render();
    const releases = holdModels();
    await act(async () => button().click());
    await type('visionBaseUrl', 'http://typed/v1');
    expect(button().disabled).toBe(false);
    await act(async () => button().click());
    expect(releases).toHaveLength(2);
    await act(async () => releases[0]!({ ok: true, models: ['old'] }));
    await flush();
    expect(list()).toBeNull();
    expect(button().disabled).toBe(true);
    await act(async () => releases[1]!({ ok: true, models: ['new'] }));
    await flush();
    expect(names().map((b) => b.textContent)).toEqual(['new']);
    expect(button().disabled).toBe(false);
  });

  it('removing the saved key clears the list', async () => {
    await render();
    await find();
    expect(list()).not.toBeNull();
    settings.json = { ...loaded, hasVisionApiKey: false, inEffect: { ...loaded.inEffect, visionApiKey: { source: 'none' } } };
    await act(async () => (elementByTestId('removeVisionApiKey') as HTMLButtonElement).click());
    await act(async () => (elementByTestId('confirmRemoveVisionApiKey') as HTMLButtonElement).click());
    await flush();
    expect(puts().map((c) => c.body)).toEqual([{ visionApiKey: null }]);
    expect(list() === null).toBe(true);
  });

  it('is busy and off while the request runs', async () => {
    await render();
    const releases = holdModels();
    await act(async () => button().click());
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('…');
    await act(async () => releases[0]!({ ok: true, models: ['m'] }));
    await flush();
    expect(button().disabled).toBe(false);
    expect(button().textContent).toBe('Find models');
  });

  it('is off while a save runs', async () => {
    await render();
    await type('visionModel', 'typed-model');
    let release!: () => void;
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'PUT'
        ? new Promise<Response>((res) => { release = () => res(new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })); })
        : inner(input, init)) as typeof fetch;
    const save = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Save settings')!;
    await act(async () => save.click());
    expect(button().disabled).toBe(true);
    await act(async () => release());
    await flush();
    expect(button().disabled).toBe(false);
  });
});
