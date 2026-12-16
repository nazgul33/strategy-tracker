// Decision 17 in the IB edit dialog: the price and fee boxes take two decimals; a prefilled four-decimal price may be shortened, never lengthened.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRowDialog } = await import('./IbPendingRowDialog');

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

describe('IbPendingRowDialog dollar boxes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        d(IbPendingRowDialog, { runId: 5, costPpm: 700, row: IB_PENDING_BY_LABEL['as-expected'], onClose: () => {}, onSaved: () => {}, onStale: () => {} }),
      ),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('typing 42.0312 into the price box leaves 42.03', async () => {
    await h.type('ibPendingPriceInput', '');
    await h.typeKeys('ibPendingPriceInput', '42.0312');
    expect(h.value('ibPendingPriceInput')).toBe('42.03');
  });

  it('the fee box takes two decimals too', async () => {
    await h.typeKeys('ibPendingFeeInput', '0.159');
    expect(h.value('ibPendingFeeInput')).toBe('0.15');
  });

  it('a prefilled four-decimal price is shown as it is, can be shortened but not lengthened', async () => {
    expect(h.value('ibPendingPriceInput')).toBe('60.0000');
    await h.typeKeys('ibPendingPriceInput', '1');
    expect(h.value('ibPendingPriceInput')).toBe('60.0000');
    await h.type('ibPendingPriceInput', '60.000');
    expect(h.value('ibPendingPriceInput')).toBe('60.000');
    await h.typeKeys('ibPendingPriceInput', '1');
    expect(h.value('ibPendingPriceInput')).toBe('60.000');
  });
});
