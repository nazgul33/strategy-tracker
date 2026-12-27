// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { inputByTestId } from '../testing/dom';
import { simFormKit } from '../testing/mrSimForm';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrSimPage } = await import('./MrSim');
const { resetDefaultCostMemo } = await import('../defaultcost');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const { st, inputByLabel, runButton, type, fillBaseFields, submitForm } = simFormKit(act);

describe('MrSimPage gap fields', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let settingsRoute: { url: string; status: number; json: unknown };

  beforeEach(() => {
    resetDefaultCostMemo();
    st.calls = [];
    settingsRoute = {
      url: '/api/settings',
      status: 200,
      json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 },
    };
    st.stub = installFetchStub([
      settingsRoute,
      { method: 'POST', url: '/api/mr/sim', status: 201, json: { id: 3, dayCount: 5 } },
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

  it('converts percent gap inputs to integer ppm on submit', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await fillBaseFields();
    await type('buyGapInput', '0.5');
    await type('sellGapInput', '2');
    await submitForm();

    expect(st.calls.length).toBe(1);
    expect(st.calls[0]!.url).toBe('/api/mr/sim');
    expect(st.calls[0]!.body.ticker).toBe('QQQ');
    expect(st.calls[0]!.body.buyGapPpm).toBe(5000);
    expect(st.calls[0]!.body.sellGapPpm).toBe(20000);
  });

  it('marks invalid gap text and disables submit until fixed', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    const buy = inputByTestId('buyGapInput');
    expect(runButton().disabled).toBe(false);
    expect(buy.getAttribute('aria-invalid')).toBeNull();

    for (const bad of ['abc', '-1', '101', '0.00001']) {
      await type('buyGapInput', bad);
      expect(buy.getAttribute('aria-invalid')).toBe('true');
      expect(runButton().disabled).toBe(true);
    }

    await type('buyGapInput', '0.5');
    expect(inputByTestId('buyGapInput').getAttribute('aria-invalid')).toBeNull();
    expect(runButton().disabled).toBe(false);

    await type('buyGapInput', '');
    expect(inputByTestId('buyGapInput').getAttribute('aria-invalid')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });

  it('prefills cost from the settings default and posts ppm, with an empty cost status', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(inputByTestId('costInput').value).toBe('0.070');
    const note = document.querySelector('[data-testid="costDefaultFailed"]');
    expect(note).not.toBeNull();
    expect(note!.getAttribute('role')).toBe('status');
    expect(note!.textContent).toBe('');
    await fillBaseFields();
    await submitForm();

    expect(st.calls.length).toBe(1);
    expect(st.calls[0]!.body.costPpm).toBe(700);
  });

  it('a failed settings load says so by the cost field', async () => {
    settingsRoute.status = 500;
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await act(async () => {
      await Promise.resolve();
    });
    const note = document.querySelector('[data-testid="costDefaultFailed"]');
    expect(note?.textContent).toBe("Couldn't load the default cost. Enter one.");
    expect(note!.closest('label')).toBeNull();
    expect(inputByTestId('costInput').value).toBe('');
  });

  it('a failed list load reads in the sim wording, with its code', async () => {
    restoreFetch();
    st.stub = installFetchStub([settingsRoute, { url: '/api/mr/sim', status: 500, json: {} }]);
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await flush();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The server hit an error (http-500). Try again.');
  });

  it('a market-data failure on run reads in words, not as the code', async () => {
    restoreFetch();
    st.stub = installFetchStub([
      settingsRoute,
      { method: 'POST', url: '/api/mr/sim', status: 502, json: { error: 'market-data:http' } },
    ]);
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await fillBaseFields();
    await submitForm();
    expect(document.body.textContent).toContain('The price provider returned an error or could not be reached');
    expect(document.body.textContent).not.toContain('market-data:http');
    expect(document.body.textContent).not.toContain('The request failed');
  });

  it('rejects a four-decimal cost without calling the API', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await fillBaseFields();
    await type('costInput', '0.0701');
    expect(inputByTestId('costInput').getAttribute('aria-invalid')).toBe('true');
    expect(runButton().disabled).toBe(true);

    // Enter in a field still fires a native submit: it must explain, not call the API.
    await act(async () => {
      document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    st.calls = st.stub.map((c) => ({ url: c.url, body: c.body as Record<string, unknown> }));
    expect(st.calls.length).toBe(0);
    expect(document.body.textContent).toContain('at most 3 decimals');
  });
});
