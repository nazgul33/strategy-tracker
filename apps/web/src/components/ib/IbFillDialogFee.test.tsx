// The fee field of IbFillDialog follows shares x price x cost (the current cycle's rate) until the operator types one.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbFillDialog auto fee', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (costPpm: number) => {
    await act(async () =>
      root.render(d(IbFillDialog, { runId: 5, costPpm, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => {}, onSaved: () => {} })),
    );
    await h.flush();
  };

  beforeEach(() => {
    calls = installFetchStub([{ method: 'POST', url: '/fills', status: 201, json: { id: 13 } }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('tracks shares x price x cost', async () => {
    await mount(700);
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '45.15');
    expect(h.value('ibFillFeeInput')).toBe('0.09');
    await h.type('ibFillSharesInput', '30');
    expect(h.value('ibFillFeeInput')).toBe('0.95');
    await h.type('ibFillPriceInput', '46');
    expect(h.value('ibFillFeeInput')).toBe('0.97');
  });

  it('uses the rate it is given', async () => {
    await mount(250);
    await h.type('ibFillSharesInput', '30');
    await h.type('ibFillPriceInput', '46');
    expect(h.value('ibFillFeeInput')).toBe('0.35');
  });

  it('stops following once a fee is typed, and follows again when it is cleared', async () => {
    await mount(700);
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '45.15');
    await h.type('ibFillFeeInput', '2.00');
    await h.type('ibFillSharesInput', '30');
    expect(h.value('ibFillFeeInput')).toBe('2.00');
    await h.type('ibFillFeeInput', '');
    expect(h.value('ibFillFeeInput')).toBe('0.95');
  });

  it('shows a zero fee for a zero cost and still sends no fee key', async () => {
    await mount(0);
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '45.15');
    expect(h.value('ibFillFeeInput')).toBe('0.00');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect('fee' in (calls[0]!.body as object)).toBe(false);
  });

  it('leaves the fee blank while shares or price cannot be read', async () => {
    await mount(700);
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', 'abc');
    expect(h.value('ibFillFeeInput')).toBe('');
  });
});
