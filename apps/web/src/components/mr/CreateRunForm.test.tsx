// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute } from '../../testing/brokerAccounts';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { alertText } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrCreateRunForm } = await import('./CreateRunForm');
const { resetDefaultCostMemo } = await import('../../defaultcost');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface FetchCall {
  url: string;
  body: Record<string, unknown>;
}

let stub: FetchCalls;
let calls: FetchCall[] = [];

function setInputValue(el: HTMLInputElement, value: string) {
  // Bypass React's value tracker so onChange fires (same as user typing).
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function inputByTestId(id: string): HTMLInputElement {
  const el = document.querySelector(`[data-testid="${id}"]`);
  if (!el || !(el instanceof HTMLInputElement)) throw new Error(`input [${id}] not found`);
  return el;
}

function inputByLabel(label: string): HTMLInputElement {
  const labelEl = Array.from(document.querySelectorAll('label')).find(
    (l) => (l.querySelector('span')?.textContent ?? '').includes(label),
  );
  if (!labelEl) throw new Error(`label containing [${label}] not found`);
  const el = labelEl.querySelector('input');
  if (!el || !(el instanceof HTMLInputElement)) throw new Error(`input for label [${label}] not found`);
  return el;
}

function createButton(): HTMLButtonElement {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Create');
  if (!btn) throw new Error('create button not found');
  return btn as HTMLButtonElement;
}

async function type(testid: string, value: string) {
  await act(async () => {
    setInputValue(inputByTestId(testid), value);
  });
}

async function submitForm() {
  await act(async () => {
    createButton().click();
  });
  // Flush the async submit handler (fetch stub resolves immediately).
  await act(async () => {
    await Promise.resolve();
  });
  // Mirror the helper's recorded non-GET calls into the local shape.
  calls = stub.map((c) => ({ url: c.url, body: c.body as Record<string, unknown> }));
}

describe('MrCreateRunForm gap fields', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    resetDefaultCostMemo();
    calls = [];
    stub = installFetchStub([
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 } },
      accountsRoute([]),
      { method: 'POST', url: '/api/mr/runs', status: 201, json: { id: 7 } },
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

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('converts percent gap inputs to integer ppm on submit', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    await type('buyGapInput', '0.5');
    await type('sellGapInput', '2');
    await submitForm();

    expect(calls.length).toBe(1);
    expect(calls[0]!.url).toBe('/api/mr/runs');
    expect(calls[0]!.body.ticker).toBe('QQQ');
    expect(calls[0]!.body.buyGapPpm).toBe(5000);
    expect(calls[0]!.body.sellGapPpm).toBe(20000);
  });

  it('submits blank gaps as explicit 0', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    await submitForm();

    expect(calls.length).toBe(1);
    expect('buyGapPpm' in calls[0]!.body).toBe(true);
    expect('sellGapPpm' in calls[0]!.body).toBe(true);
    expect(calls[0]!.body.buyGapPpm).toBe(0);
    expect(calls[0]!.body.sellGapPpm).toBe(0);
  });

  it('marks invalid gap text and disables create until fixed', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    const buy = inputByTestId('buyGapInput');
    const btn = createButton();
    expect(btn.disabled).toBe(false);
    expect(buy.getAttribute('aria-invalid')).toBeNull();

    for (const bad of ['abc', '-1', '101', '0.00001']) {
      await type('buyGapInput', bad);
      expect(buy.getAttribute('aria-invalid')).toBe('true');
      expect(createButton().disabled).toBe(true);
    }

    await type('buyGapInput', '0.5');
    expect(inputByTestId('buyGapInput').getAttribute('aria-invalid')).toBeNull();
    expect(createButton().disabled).toBe(false);

    await type('buyGapInput', '');
    expect(inputByTestId('buyGapInput').getAttribute('aria-invalid')).toBeNull();
    expect(createButton().disabled).toBe(false);
  });

  it('does not leak the invalid prop to the DOM', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await type('buyGapInput', 'abc');
    const el = inputByTestId('buyGapInput');
    expect(el.getAttribute('invalid')).toBeNull();
    expect(el.getAttribute('aria-invalid')).toBe('true');
  });

  it('posts cutLossPpm from a one-decimal percent', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    await type('cutLossInput', '3.5');
    expect(inputByTestId('cutLossInput').getAttribute('aria-invalid')).toBeNull();
    await submitForm();

    expect(calls.length).toBe(1);
    expect(calls[0]!.body.cutLossPpm).toBe(35_000);
  });

  it('sends cutLossPpm 0 when the field is blank', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    await submitForm();

    expect(calls.length).toBe(1);
    expect(calls[0]!.body.cutLossPpm).toBe(0);
  });

  it('marks 3.55 and 60 invalid, disables create and posts nothing', async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    for (const bad of ['3.55', '60', 'abc', '-1']) {
      await type('cutLossInput', bad);
      expect(inputByTestId('cutLossInput').getAttribute('aria-invalid')).toBe('true');
      expect(createButton().disabled).toBe(true);
    }
    await submitForm();
    expect(calls.length).toBe(0);

    await type('cutLossInput', '50');
    expect(inputByTestId('cutLossInput').getAttribute('aria-invalid')).toBeNull();
    expect(createButton().disabled).toBe(false);
  });

  const fillAndSubmit = async () => {
    await act(async () => {
      root.render(d(MrCreateRunForm));
    });
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '10000');
    });
    await submitForm();
  };

  it('a refused create keeps its code in worded copy', async () => {
    restoreFetch();
    stub = installFetchStub([
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 } },
      accountsRoute([]),
      { method: 'POST', url: '/api/mr/runs', status: 400, json: { error: 'invalid poolCents' } },
    ]);
    await fillAndSubmit();
    expect(alertText()).toBe('The request failed (invalid poolCents).');
  });

  it('a seed dated after today is worded', async () => {
    restoreFetch();
    stub = installFetchStub([
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 } },
      accountsRoute([]),
      { method: 'POST', url: '/api/mr/runs', status: 422, json: { error: 'fill-date-in-future' } },
    ]);
    await fillAndSubmit();
    expect(alertText()).toBe('The trade date is after today (New York time).');
  });

  it('a taken name is worded', async () => {
    restoreFetch();
    stub = installFetchStub([
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', digestLang: 'en', hasVisionApiKey: false, defaultCostPpm: 700 } },
      accountsRoute([]),
      { method: 'POST', url: '/api/mr/runs', status: 409, json: { error: 'name-taken' } },
    ]);
    await fillAndSubmit();
    expect(alertText()).toBe('Another run already uses this name. Choose a different name.');
  });

  it('a create with the server unreachable is worded', async () => {
    goOffline('POST', '/api/mr/runs');
    await fillAndSubmit();
    expect(alertText()).toBe('Could not reach the server. Check the connection and try again.');
  });
});
