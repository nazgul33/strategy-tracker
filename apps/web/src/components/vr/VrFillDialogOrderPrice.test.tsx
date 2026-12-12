// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_FILLS } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrFillDialog } = await import('./VrFillDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };
const CAPTURED = { ...VR_FILLS[0]!, source: 'capture' as const, orderPrice: '443900' };

describe('VrFillDialog order price and the opening-fill warning', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(d(VrFillDialog, { runId: 5, costPpm: 700, today: '2026-12-09', onClose: () => {}, onSaved: () => {}, ...props })),
    );
    await h.flush();
  };

  beforeEach(() => {
    calls = installFetchStub([post, put, del, { url: '/fills', json: VR_FILLS }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the fill dialog sends the order price', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.type('vrFillOrderPriceInput', '44.39');
    await h.submit();
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '45.15', filledOn: '2026-12-09', orderPrice: '44.39' });
  });

  it('an add with the order price blank sends no orderPrice key', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.submit();
    expect('orderPrice' in (calls[0]!.body as object)).toBe(false);
  });

  it('an edit shows the stored order price, keeps it when untouched and clears it when emptied', async () => {
    await mount({ fill: CAPTURED });
    expect(h.value('vrFillOrderPriceInput')).toBe('44.3900');
    await h.type('vrFillSharesInput', '4');
    await h.click('Save');
    expect('orderPrice' in (calls[0]!.body as object)).toBe(false);

    calls.reset();
    await mount({ fill: CAPTURED, key: 'again' });
    await h.type('vrFillOrderPriceInput', '');
    await h.click('Save');
    expect((calls[0]!.body as { orderPrice?: string }).orderPrice).toBe('');
  });

  it('refuses a bad order price on the client with its own words and sends nothing', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.type('vrFillOrderPriceInput', 'abc');
    await h.submitForm();
    expect(h.errorText()).toBe('Enter an order price above $0 with at most 4 decimals, or leave it empty.');
    expect(calls).toHaveLength(0);
    expect(inputByTestId('vrFillOrderPriceInput').value).toBe('abc');
  });

  it('deleting an opening fill warns', async () => {
    await mount({ fill: { ...VR_FILLS[0]!, inOpen: true }, startOnDelete: true });
    const text = document.querySelector('[role="dialog"]')!.textContent!;
    expect(text).toContain('Delete this fill (3 shares)?');
    expect(text).toContain('Edit it instead: deleting and typing it again counts it against the ladder.');
  });

  it('deleting any other fill does not carry the opening-fill warning', async () => {
    await mount({ fill: VR_FILLS[0], startOnDelete: true });
    expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain('Edit it instead');
  });
});
