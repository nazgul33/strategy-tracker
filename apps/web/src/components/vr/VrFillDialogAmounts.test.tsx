// The amounts of VrFillDialog. The fee field follows shares x price x cost until the operator types one. Every dollar box (price, order price,
// fee) takes two decimals (decision 17); a prefilled four-decimal figure may be shortened, never lengthened. In the Order price field, absent
// keeps the stored price and an empty field clears it.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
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
const CAPTURED = { ...VR_FILLS[0]!, source: 'capture' as const, orderPrice: '443900' };

describe('VrFillDialog fee, dollar boxes and order price', () => {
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
    calls = installFetchStub([post, put, { url: '/fills', json: VR_FILLS }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the automatic fee tracks shares x price x cost, also after a dropped keystroke in the fee box', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    expect(h.value('vrFillFeeInput')).toBe('0.09');
    // A third decimal is dropped and does not mark the fee as typed.
    await h.typeKeys('vrFillFeeInput', '9');
    expect(h.value('vrFillFeeInput')).toBe('0.09');
    await h.type('vrFillSharesInput', '30');
    expect(h.value('vrFillFeeInput')).toBe('0.95');
    await h.type('vrFillPriceInput', '46');
    expect(h.value('vrFillFeeInput')).toBe('0.97');
  });

  it('stops following once a fee is typed, and follows again when it is cleared', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.type('vrFillFeeInput', '2.00');
    await h.type('vrFillSharesInput', '30');
    expect(h.value('vrFillFeeInput')).toBe('2.00');
    await h.type('vrFillFeeInput', '');
    expect(h.value('vrFillFeeInput')).toBe('0.95');
  });

  it('the price, order price and fee boxes take two decimals', async () => {
    await mount();
    await h.typeKeys('vrFillPriceInput', '42.0312');
    expect(h.value('vrFillPriceInput')).toBe('42.03');
    await h.typeKeys('vrFillOrderPriceInput', '44.3999');
    expect(h.value('vrFillOrderPriceInput')).toBe('44.39');
    await h.typeKeys('vrFillFeeInput', '1.239');
    expect(h.value('vrFillFeeInput')).toBe('1.23');
  });

  it('a prefilled four-decimal order price is shown as it is, can be shortened but not lengthened', async () => {
    await mount({ fill: CAPTURED });
    expect(h.value('vrFillOrderPriceInput')).toBe('44.3900');
    await h.typeKeys('vrFillOrderPriceInput', '7');
    expect(h.value('vrFillOrderPriceInput')).toBe('44.3900');
    await h.type('vrFillOrderPriceInput', '44.390');
    expect(h.value('vrFillOrderPriceInput')).toBe('44.390');
    await h.typeKeys('vrFillOrderPriceInput', '7');
    expect(h.value('vrFillOrderPriceInput')).toBe('44.390');
  });

  it('the fill dialog sends the order price', async () => {
    await mount();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.type('vrFillOrderPriceInput', '44.39');
    await h.submit();
    expect(calls[0]!.body).toEqual({ side: 'buy', shares: 3, price: '45.15', filledOn: '2026-12-09', orderPrice: '44.39' });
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
});
