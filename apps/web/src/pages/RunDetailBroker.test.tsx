// RunDetailPage: the Broker panel of an account run, which has no screenshot upload; an mPOP run is as before.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import type { RunBrokerDto } from '../api.runBroker.types';
import { byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { mrViewOf } from '../testing/mrPending';
import { brokerAsk, brokerOrder, runBroker, runBrokerRoute } from '../testing/runBroker';
import { RUN, SUB_ROUTES } from '../testing/runDetail';
import { SPLIT_HELD, splitRoute } from '../testing/runSplits';
import { countGets } from '../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunDetailPage } = await import('./RunDetail');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('RunDetailPage broker', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let brokerRoute: Route;
  let runReads = 0;

  async function mount(broker: RunBrokerDto | null, first: Route[] = [], initialTab?: 'pending') {
    brokerRoute = runBrokerRoute(1, broker);
    calls = installFetchStub([
      { method: 'POST', url: '/api/runs/1/broker/asks/', json: { answered: 'now', route: 'run', runId: 1 } },
      brokerRoute,
      ...first,
      { url: '/api/pending/view?runId=1', json: mrViewOf() },
      ...SUB_ROUTES,
      {
        url: '/api/runs/1',
        get json() {
          runReads += 1;
          return RUN;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1, initialTab })));
    await flush();
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('an account run shows the Broker panel and no Upload button', async () => {
    await mount(runBroker({ orders: [brokerOrder()] }), [splitRoute(1, SPLIT_HELD)]);
    const panel = byId('brokerPanel')!;
    expect(panel.textContent).toContain('Main US · Meritz · ****7801');
    expect(panel.textContent).toContain('Buy 3 sh LOC $20.00 · filled 3 · filled · by you');
    expect(byId('uploadScreenshot')).toBeNull();
    // Typing a fill stays: it is the last button of the header.
    expect(byId('tabManual')).not.toBeNull();
    expect(byId('tabManual')!.nextElementSibling).toBeNull();
    // The panel is the card right under the split banner, above the figures.
    const card = byId('splitHoldBanner')!.nextElementSibling!;
    expect(card.contains(panel)).toBe(true);
    expect(card.nextElementSibling!.textContent).toContain('Cash');
  });

  it('an mPOP run shows no panel and keeps Upload', async () => {
    await mount(null);
    expect(byId('brokerPanel')).toBeNull();
    expect(byId('uploadScreenshot')!.textContent).toBe('Upload screenshot');
    expect(byId('tabManual')!.nextElementSibling).toBe(byId('uploadScreenshot'));
  });

  it('answering an ask reads the broker and the run again', async () => {
    await mount(runBroker({ asks: [brokerAsk()] }), [], 'pending');
    const brokerGets = countGets('/api/runs/1/broker');
    const pendingGets = countGets('/api/pending/view');
    const runBefore = runReads;
    brokerRoute.json = { broker: runBroker() };
    await act(async () => byId('brokerAskRun-42')!.click());
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/1/broker/asks/42', body: { to: 'run' } }]);
    expect(brokerGets()).toBe(1);
    expect(byId('brokerAsks')).toBeNull();
    expect(byId('brokerPanel')).not.toBeNull();
    // The rows the answer wrote wait in Pending: the open tab reads its view again, in place.
    expect(pendingGets()).toBe(1);
    expect(runReads).toBe(runBefore + 1);
  });
});
