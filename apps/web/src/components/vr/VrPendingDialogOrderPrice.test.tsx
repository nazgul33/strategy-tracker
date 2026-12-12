// VrPendingDialog: the Order price field of a waiting row. Absent keeps the stored one, an empty field or 0 clears it.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { VR_PENDING } from '../../testing/vr';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingDialog } = await import('./VrPendingDialog');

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

const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };

describe('VrPendingDialog order price', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (row = VR_PENDING[0]!) => {
    await act(async () =>
      root.render(d(VrPendingDialog, { runId: 5, costPpm: 700, row, onClose: () => {}, onSaved: () => {}, onStale: () => {} })),
    );
    await h.flush();
  };

  beforeEach(() => {
    put.status = 204;
    calls = installFetchStub([put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the edit dialog sets, keeps and clears the order price', async () => {
    await mount();
    expect(h.value('vrPendingOrderPriceInput')).toBe('44.3900');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Order price (optional)');

    await h.type('vrPendingSharesInput', '4');
    await h.submit();
    expect('orderPrice' in (calls[0]!.body as object)).toBe(false);

    calls.reset();
    await h.type('vrPendingOrderPriceInput', '44.5');
    await h.submit();
    expect(calls[0]!.body).toMatchObject({ orderPrice: '44.5' });

    calls.reset();
    await h.type('vrPendingOrderPriceInput', '');
    await h.submit();
    expect(calls[0]!.body).toMatchObject({ orderPrice: '' });
  });

  it('sets an order price on a row that had none', async () => {
    await mount(VR_PENDING[1]!);
    expect(h.value('vrPendingOrderPriceInput')).toBe('');
    await h.type('vrPendingOrderPriceInput', '44.39');
    await h.submit();
    expect(calls[0]!.body).toMatchObject({ orderPrice: '44.39' });
  });

  it('a row with no order price saved unchanged sends no orderPrice key', async () => {
    await mount(VR_PENDING[1]!);
    await h.submit();
    expect('orderPrice' in (calls[0]!.body as object)).toBe(false);
  });

  it('refuses an order price that is not a USD amount, and sends nothing', async () => {
    await mount();
    await h.type('vrPendingOrderPriceInput', 'abc');
    await h.submit();
    expect(calls).toHaveLength(0);
    expect(h.errorText()).toBe('Enter an order price above $0 with at most 4 decimals, or leave it empty.');
  });
});
