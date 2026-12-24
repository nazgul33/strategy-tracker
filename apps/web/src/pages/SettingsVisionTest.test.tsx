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

describe('SettingsPage: Test connection', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let probe: Route;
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
    probe = { method: 'POST', url: '/api/settings/vision-test', json: { ok: true, ms: 412, model: 'served-model' } };
    settings = { url: '/api/settings', json: loaded };
    stub = installFetchStub([
      probe,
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
  const button = () => elementByTestId('testVision') as HTMLButtonElement;
  const run = async () => {
    await act(async () => {
      button().click();
    });
    await flush();
  };
  const result = () => container.querySelector('[data-testid="visionTestResult"]')?.textContent ?? null;
  const probes = () => stub.filter((c) => c.url === '/api/settings/vision-test');

  it('has a "Test connection" button and no result line until it is pressed', async () => {
    await render();
    expect(button().textContent).toBe('Test connection');
    expect(result()).toBeNull();
  });

  it('with nothing changed sends an empty body, and says who answered and how fast', async () => {
    await render();
    await run();
    expect(probes()).toHaveLength(1);
    expect(probes()[0]).toMatchObject({ method: 'POST', body: {} });
    expect(result()).toBe('Connected: served-model answered in 412 ms.');
  });

  it('sends only the fields that differ from the saved ones, the key only when typed', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionBaseUrl'), 'http://typed/v1'));
    await run();
    expect(probes()[0]!.body).toEqual({ visionBaseUrl: 'http://typed/v1' });
    await act(async () => setInputValue(inputByTestId('visionModel'), 'typed-model'));
    await act(async () => setInputValue(inputByTestId('visionApiKey'), 'sk-typed'));
    await run();
    expect(probes()[1]!.body).toEqual({ visionBaseUrl: 'http://typed/v1', visionModel: 'typed-model', visionApiKey: 'sk-typed' });
    await act(async () => setInputValue(inputByTestId('visionBaseUrl'), 'http://stored/v1'));
    await act(async () => setInputValue(inputByTestId('visionModel'), 'stored-model'));
    await act(async () => setInputValue(inputByTestId('visionApiKey'), ''));
    await run();
    expect(probes()[2]!.body).toEqual({});
  });

  it('does not save: no PUT, the typed values stay in the form', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'typed-model'));
    await act(async () => setInputValue(inputByTestId('visionApiKey'), 'sk-typed'));
    await run();
    expect(stub.filter((c) => c.method === 'PUT')).toEqual([]);
    expect(inputByTestId('visionModel').value).toBe('typed-model');
    expect(inputByTestId('visionApiKey').value).toBe('sk-typed');
    expect(container.textContent).not.toContain('Settings saved.');
  });

  it('shows a busy button while the test runs and disables a second press', async () => {
    await render();
    let release!: (r: Response) => void;
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/vision-test')
        ? new Promise<Response>((res) => { release = res; })
        : inner(input, init)) as typeof fetch;
    await act(async () => {
      button().click();
    });
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('…');
    await act(async () => {
      release(new Response(JSON.stringify({ ok: true, ms: 5, model: 'm' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    });
    await flush();
    expect(button().disabled).toBe(false);
    expect(result()).toBe('Connected: m answered in 5 ms.');
  });

  it('when the server names no model, the model tried is named', async () => {
    probe.json = { ok: true, ms: 9, model: null };
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'typed-model'));
    await run();
    expect(result()).toBe('Connected: typed-model answered in 9 ms.');
  });

  it('http: the extractor words and the detail', async () => {
    probe.json = { ok: false, reason: 'http', detail: 'http 401: bad key' };
    await render();
    await run();
    expect(result()).toContain('The vision service did not accept the request.');
    expect(result()).toContain('Original error: http 401: bad key');
  });

  it('incompatible: the extractor words and the detail', async () => {
    probe.json = { ok: false, reason: 'incompatible', detail: 'response body not json' };
    await render();
    await run();
    expect(result()).toContain('The vision service answered, but not as an OpenAI-compatible API.');
    expect(result()).toContain('Original error: response body not json');
  });

  it('timeout and not-configured have their own lines', async () => {
    probe.json = { ok: false, reason: 'timeout', detail: 'vision timed out' };
    await render();
    await run();
    expect(result()).toBe('The vision service did not answer within the time limit.');
    probe.json = { ok: false, reason: 'not-configured' };
    await run();
    expect(result()).toBe('Vision is not set up: enter a base URL and a model first.');
  });

  it('a failed request to the app is worded and names no vision reason', async () => {
    probe.status = 500;
    probe.json = { error: 'internal' };
    await render();
    await run();
    expect(result()).toBeTruthy();
    expect(result()).not.toContain('Connected');
  });

  it('a new result replaces the old one, and editing a vision field clears it', async () => {
    await render();
    await run();
    expect(result()).toContain('Connected');
    await act(async () => setInputValue(inputByTestId('visionModel'), 'other'));
    expect(result()).toBeNull();
  });

  it('drops an answer to values since edited, and one to a request a newer press replaced', async () => {
    await render();
    const releases: Array<(r: Response) => void> = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/vision-test')
        ? new Promise<Response>((res) => { releases.push(res); })
        : inner(input, init)) as typeof fetch;
    const answer = (i: number, model: string) =>
      act(async () => {
        releases[i]!(new Response(JSON.stringify({ ok: true, ms: 5, model }), { status: 200, headers: { 'content-type': 'application/json' } }));
      });
    await act(async () => {
      button().click();
    });
    await act(async () => setInputValue(inputByTestId('visionModel'), 'edited'));
    expect(button().disabled).toBe(false);
    await act(async () => {
      button().click();
    });
    await answer(0, 'old');
    await flush();
    expect(result()).toBeNull();
    expect(button().disabled).toBe(true);
    await answer(1, 'new');
    await flush();
    expect(result()).toBe('Connected: new answered in 5 ms.');
  });

  it('an old request that fails after a newer press shows nothing', async () => {
    await render();
    const rejects: Array<(e: Error) => void> = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/vision-test')
        ? new Promise<Response>((_, reject) => { rejects.push(reject); })
        : inner(input, init)) as typeof fetch;
    await act(async () => button().click());
    await act(async () => setInputValue(inputByTestId('visionModel'), 'edited'));
    await act(async () => button().click());
    await act(async () => rejects[0]!(new TypeError('gone')));
    await flush();
    expect(result()).toBeNull();
    expect(button().disabled).toBe(true);
    await act(async () => rejects[1]!(new TypeError('gone')));
    await flush();
    expect(result()).not.toBeNull();
    expect(button().disabled).toBe(false);
  });

  it('removing the saved key clears the result', async () => {
    await render();
    await run();
    expect(result()).toContain('Connected');
    settings.json = { ...loaded, hasVisionApiKey: false, inEffect: { ...loaded.inEffect, visionApiKey: { source: 'none' } } };
    await act(async () => (elementByTestId('removeVisionApiKey') as HTMLButtonElement).click());
    await act(async () => (elementByTestId('confirmRemoveVisionApiKey') as HTMLButtonElement).click());
    await flush();
    expect(result()).toBeNull();
  });
});
