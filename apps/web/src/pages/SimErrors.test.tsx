// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { inputByTestId } from '../testing/dom';
import { simFormKit } from '../testing/simForm';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SimPage } = await import('./Sim');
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

describe('SimPage gap fields', () => {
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
      { method: 'POST', url: '/api/sim', status: 201, json: { id: 3, dayCount: 5 } },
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

  it('a failed list load reads in the sim wording, with its code', async () => {
    restoreFetch();
    st.stub = installFetchStub([settingsRoute, { url: '/api/sim', status: 500, json: {} }]);
    await act(async () => {
      root.render(d(SimPage));
    });
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The server hit an error (http-500). Try again.');
  });

  it('sends cut-loss as ppm', async () => {
    await act(async () => {
      root.render(d(SimPage));
    });
    await fillBaseFields();
    await type('cutLossInput', '3.5');
    await submitForm();
    expect(st.calls.length).toBe(1);
    expect(st.calls[0]!.body.cutLossPpm).toBe(35_000);
  });

  it('blank cut-loss is an explicit 0', async () => {
    await act(async () => {
      root.render(d(SimPage));
    });
    await fillBaseFields();
    await submitForm();
    expect(st.calls[0]!.body.cutLossPpm).toBe(0);
  });

  it('a market-data failure on run reads in words, not as the code', async () => {
    restoreFetch();
    st.stub = installFetchStub([
      settingsRoute,
      { method: 'POST', url: '/api/sim', status: 502, json: { error: 'market-data:http' } },
    ]);
    await act(async () => {
      root.render(d(SimPage));
    });
    await fillBaseFields();
    await submitForm();
    expect(document.body.textContent).toContain('The price provider returned an error or could not be reached');
    expect(document.body.textContent).not.toContain('market-data:http');
    expect(document.body.textContent).not.toContain('The request failed');
  });

  it('marks 3.55 invalid with the shared rule and disables submit', async () => {
    await act(async () => {
      root.render(d(SimPage));
    });
    await fillBaseFields();
    await type('cutLossInput', '3.55');
    expect(inputByTestId('cutLossInput').getAttribute('aria-invalid')).toBe('true');
    expect(runButton().disabled).toBe(true);
    await type('cutLossInput', '3.5');
    expect(inputByTestId('cutLossInput').getAttribute('aria-invalid')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });

  it('rejects a four-decimal cost without calling the API', async () => {
    await act(async () => {
      root.render(d(SimPage));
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

