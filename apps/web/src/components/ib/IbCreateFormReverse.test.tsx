// The price-trigger box of the create form. react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { SETTINGS_ROUTE } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCreateForm } = await import('./IbCreateForm');
const { resetDefaultCostMemo } = await import('../../defaultcost');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('IbCreateForm price trigger', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;

  const type = (testid: string, value: string) => act(async () => setInputValue(inputByTestId(testid), value));
  const submit = async () => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Create')!;
    await act(async () => btn.click());
    await flush();
  };
  const fill = async () => {
    await type('ibNameInput', 'TQQQ infinite');
    await type('ibTickerInput', 'tqqq');
    await type('ibPoolInput', '10000');
  };

  beforeEach(async () => {
    resetDefaultCostMemo();
    stub = installFetchStub([SETTINGS_ROUTE, { method: 'POST', url: '/api/ib/runs', status: 201, json: { id: 7 } }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbCreateForm, { onCreated: () => {}, onCancel: () => {} })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the box starts off and is left out of the body when not ticked', async () => {
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(false);
    await fill();
    await submit();
    expect(stub).toHaveLength(1);
    expect('reverseOnPrice' in (stub[0]!.body as object)).toBe(false);
  });

  it('the box is sent as reverseOnPrice: true when ticked', async () => {
    await fill();
    await act(async () => inputByTestId('ibReverseOnPrice').click());
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(true);
    await submit();
    expect(stub[0]!.body).toMatchObject({ ticker: 'TQQQ', reverseOnPrice: true });
  });
});
