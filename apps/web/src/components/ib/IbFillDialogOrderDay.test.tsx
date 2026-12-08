// IbFillDialog: the take-profit warning of a date that has orders but is no assumed day (the order day, the day not counted yet).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbOrderDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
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

const ORDERS: IbOrderDto[] = [
  { side: 'sell', type: 'loc', kind: 'quarter', price: '331000', shares: 25, remarks: [] },
  { side: 'sell', type: 'limit', kind: 'take-profit', price: '362000', shares: 75, remarks: [] },
];

describe('IbFillDialog order-day take-profit warning', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, {
          runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', orderDays: [{ date: '2026-12-09', orders: ORDERS }],
          onClose: () => {}, onSaved: () => {}, ...props,
        }),
      ),
    );
    await h.flush();
  };
  const warning = () => document.querySelector('[data-testid="ibFillSettleWarning"]')?.textContent ?? null;

  beforeEach(() => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('warns for a take-profit sell typed with the shares of a quarter sell of the order day, and not for another kind or without orderDays', async () => {
    await mount();
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '25');
    expect(warning()).toBeNull();
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toStartWith('On 2026-12-09 the Sell · Limit on close (LOC) · 25 · $33.10 · Quarter sell was sent for the same 25 shares');
    await h.choose('ibFillKindSelect', 'quarter');
    expect(warning()).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    await mount({ orderDays: undefined });
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '25');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(warning()).toBeNull();
  });
});
