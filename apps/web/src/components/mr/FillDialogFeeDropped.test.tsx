// Decision 17 in the MR fill dialog: a fee key that is dropped (a third decimal) does not mark the automatic fee as typed.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillDialog } = await import('./FillDialog');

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

describe('MrFillDialog fee box', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        d(MrFillDialog, {
          runId: 7,
          initialSide: 'buy',
          costPpm: 700,
          heldBuckets: [],
          mergeableBuckets: [],
          emptyBuckets: [0],
          onClose: () => {},
          onSaved: () => {},
        }),
      ),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a dropped fee key does not mark the fee typed', async () => {
    await h.type('manualSharesInput', '3');
    await h.type('manualPriceInput', '45.15');
    const auto = h.value('manualFeeInput');
    expect(auto).not.toBe('');
    await h.typeKeys('manualFeeInput', '9');
    expect(h.value('manualFeeInput')).toBe(auto);
    await h.type('manualSharesInput', '30');
    expect(h.value('manualFeeInput')).not.toBe(auto);
  });
});
