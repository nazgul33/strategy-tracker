// A write made outside an open Orders tab: the list is read again in place, so what is open stays.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, setInputValue } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, buttonByText, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunPage } = await import('./MrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let calls: FetchCalls;
const { flush } = runDetailHelpers({ act, calls: () => calls });

const order = (id: number, tradeDate: string, status: string) => ({
  id, runId: 1, tradeDate, kind: 'buy_loc', bucketIdx: 0, limitPrice: '1030000', shares: id, status, skipReason: null, cancelReason: null,
});

describe('MrRunPage with the Orders tab open', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let orders: unknown[];
  let reads: number;
  let status: string;

  beforeEach(async () => {
    orders = [order(1, '2026-11-11', 'stale'), order(2, '2026-11-12', 'open')];
    reads = 0;
    status = 'active';
    calls = installFetchStub([
      {
        url: '/api/mr/runs/1/orders',
        get json() {
          reads += 1;
          return orders;
        },
      },
      ...runDetailRoutes(() => ({ ...RUN, status })),
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    window.location.hash = '';
  });

  const press = async (el: HTMLElement | null) => {
    await act(async () => el!.click());
    await flush();
  };
  const openDates = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid^="mrDay-"][aria-expanded="true"]')].map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const dialogButton = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === text)!;

  it('booking a fill with the Orders tab shown re-reads the orders once', async () => {
    await press(byId('mrDay-2026-11-11'));
    const before = reads;

    await press(byId('tabManual'));
    await act(async () => {
      setInputValue(byId('manualSharesInput') as HTMLInputElement, '5');
      setInputValue(byId('manualPriceInput') as HTMLInputElement, '12.5');
    });
    orders = [order(1, '2026-11-11', 'stale'), order(2, '2026-11-12', 'filled')];
    await press(dialogButton('Add fill'));

    expect(reads).toBe(before + 1);
    expect(byId('mrDay-2026-11-12')!.textContent).toContain('1 filled');
    expect(openDates()).toEqual(['2026-11-12', '2026-11-11']);
  });

  it('closing the run cancels its open orders, so the list is read again once', async () => {
    const before = reads;
    await press(buttonByText('Close'));
    status = 'closed';
    orders = [order(1, '2026-11-11', 'stale'), order(2, '2026-11-12', 'cancelled')];
    await press(dialogButton('Confirm'));

    expect(reads).toBe(before + 1);
    expect(byId('mrDay-2026-11-12')!.textContent).toContain('1 cancelled');
  });

  it('pausing the run changes no order, so the list is not read again', async () => {
    const before = reads;
    status = 'paused';
    await press(buttonByText('Pause'));
    expect(reads).toBe(before);
  });
});
