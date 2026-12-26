// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { inputByTestId } from '../testing/dom';
import { simFormKit } from '../testing/mrSimForm';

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

  it('asks for no name and posts none', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    const labels = Array.from(document.querySelectorAll('label span')).map((s) => s.textContent ?? '');
    expect(labels.some((l) => l.trim() === 'Name')).toBe(false);
    await fillBaseFields();
    await submitForm();
    expect(st.calls.length).toBe(1);
    expect('name' in st.calls[0]!.body).toBe(false);
  });

  it('submits blank gaps as explicit 0', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await fillBaseFields();
    await submitForm();

    expect(st.calls.length).toBe(1);
    expect(st.calls[0]!.body.buyGapPpm).toBe(0);
    expect(st.calls[0]!.body.sellGapPpm).toBe(0);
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

  it('prefills cost from the settings default and posts ppm', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(inputByTestId('costInput').value).toBe('0.070');
    await fillBaseFields();
    await submitForm();

    expect(st.calls.length).toBe(1);
    expect(st.calls[0]!.body.costPpm).toBe(700);
  });

  it('a settings load that succeeded leaves the cost status empty', async () => {
    await act(async () => {
      root.render(d(MrSimPage));
    });
    await act(async () => {
      await Promise.resolve();
    });
    const note = document.querySelector('[data-testid="costDefaultFailed"]');
    expect(note).not.toBeNull();
    expect(note!.getAttribute('role')).toBe('status');
    expect(note!.textContent).toBe('');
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
});
