// Decision 17 in the VR fill dialog: every dollar box (price, order price, fee) takes two decimals; a prefilled four-decimal figure may be
// shortened, never lengthened.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { VR_FILLS } from '../../testing/vr';
import { vrDialogHelpers } from '../../testing/vrDialog';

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

const CAPTURED = { ...VR_FILLS[0]!, source: 'capture' as const, orderPrice: '443900' };

describe('VrFillDialog dollar boxes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(d(VrFillDialog, { runId: 5, costPpm: 700, today: '2026-12-09', onClose: () => {}, onSaved: () => {}, ...props })),
    );
    await h.flush();
  };

  beforeEach(() => {
    installFetchStub([{ url: '/fills', json: VR_FILLS }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('typing 42.0312 into the price box leaves 42.03', async () => {
    await mount();
    await h.typeKeys('vrFillPriceInput', '42.0312');
    expect(h.value('vrFillPriceInput')).toBe('42.03');
  });

  it('the order price and the fee box take two decimals too', async () => {
    await mount();
    await h.typeKeys('vrFillOrderPriceInput', '44.3999');
    expect(h.value('vrFillOrderPriceInput')).toBe('44.39');
    await h.typeKeys('vrFillFeeInput', '1.239');
    expect(h.value('vrFillFeeInput')).toBe('1.23');
  });

  it('a dropped keystroke in the fee box does not mark the automatic fee as typed', async () => {
    await mount();
    await h.typeKeys('vrFillSharesInput', '3');
    await h.typeKeys('vrFillPriceInput', '45.15');
    const auto = h.value('vrFillFeeInput');
    expect(auto).not.toBe('');
    await h.typeKeys('vrFillFeeInput', '9');
    await h.type('vrFillSharesInput', '30');
    expect(h.value('vrFillFeeInput')).not.toBe(auto);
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
});
