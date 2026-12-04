// IbPendingRowDialog: the "Which order" field of a waiting fill.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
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

const ROW = IB_PENDING_BY_LABEL['as-expected'];
const NO_ORDER = IB_PENDING_BY_LABEL['not-expected'];

describe('IbPendingRowDialog order kind', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const mount = async (row = ROW) => {
    await act(async () =>
      root.render(d(IbPendingRowDialog, { runId: 5, costPpm: 700, row, onClose: () => undefined, onSaved: () => undefined, onStale: () => undefined })),
    );
    await h.flush();
  };
  const select = () => elementByTestId('ibPendingKindSelect') as HTMLSelectElement;
  const options = () => [...select().options].map((o) => [o.value, o.textContent]);

  beforeEach(() => {
    calls = installFetchStub([{ method: 'PUT', url: '/pending/', status: 204, json: undefined }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('starts at "From the matched order (kind)" for a row with an order, and sends null for it', async () => {
    await mount();
    expect(options()[0]).toEqual(['', 'From the matched order (Main buy)']);
    expect(options()).toHaveLength(8);
    expect(select().value).toBe('');
    await h.submit();
    expect((calls[0]!.body as Record<string, unknown>).orderKind).toBeNull();
  });

  it('starts at "Not set" for a row with no order, and sends null for it', async () => {
    await mount(NO_ORDER);
    expect(options()[0]).toEqual(['', 'Not set']);
    await h.submit();
    expect((calls[0]!.body as Record<string, unknown>).orderKind).toBeNull();
  });

  it('sends the kind chosen, and starts at the kind the row has saved', async () => {
    await mount();
    await h.choose('ibPendingKindSelect', 'quarter');
    await h.submit();
    expect((calls[0]!.body as Record<string, unknown>).orderKind).toBe('quarter');
  });

  it('prefills a saved kind, and choosing the first option clears it', async () => {
    await mount({ ...ROW, orderKind: 'take-profit', bookKind: 'take-profit' });
    expect(select().value).toBe('take-profit');
    await h.choose('ibPendingKindSelect', '');
    await h.submit();
    expect((calls[0]!.body as Record<string, unknown>).orderKind).toBeNull();
  });
});
