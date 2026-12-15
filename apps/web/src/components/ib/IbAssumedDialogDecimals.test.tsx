// Decision 17 in the IB "Edit and book" dialog: the price and fee boxes of a line take two decimals; a shown four-decimal price may be shortened,
// never lengthened.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbAssumedDialog } = await import('./IbAssumedDialog');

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

describe('IbAssumedDialog dollar boxes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(IbAssumedDialog, { runId: 5, day: IB_DAY_FILLED, costPpm: 700, takeProfitType: 'loc', onClose: () => {}, onSaved: () => {} })),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('typing 42.0312 into a line price leaves 42.03, and the fee takes two decimals', async () => {
    await h.type('ibAssumedPrice-0', '');
    await h.typeKeys('ibAssumedPrice-0', '42.0312');
    expect(h.value('ibAssumedPrice-0')).toBe('42.03');
    await h.type('ibAssumedFee-0', '0.1');
    await h.typeKeys('ibAssumedFee-0', '59');
    expect(h.value('ibAssumedFee-0')).toBe('0.15');
  });

  it('a shown four-decimal price can be shortened but not lengthened', async () => {
    expect(h.value('ibAssumedPrice-0')).toBe('60.0000');
    await h.typeKeys('ibAssumedPrice-0', '1');
    expect(h.value('ibAssumedPrice-0')).toBe('60.0000');
    await h.type('ibAssumedPrice-0', '60.000');
    await h.typeKeys('ibAssumedPrice-0', '1');
    expect(h.value('ibAssumedPrice-0')).toBe('60.000');
  });
});
