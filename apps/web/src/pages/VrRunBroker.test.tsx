// VrRunPage: the Broker panel of an account run, which has no screenshot upload; an mPOP run is as before.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import type { RunBrokerDto } from '../api.runBroker.types';
import type { VrRunDetailDto } from '../api.vr.types';
import { buttonByText, byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { brokerAsk, brokerOrder, runBroker, runBrokerRoute } from '../testing/runBroker';
import { splitRoute } from '../testing/runSplits';
import { countGets } from '../testing/upload';
import { VR_DETAIL, VR_PENDING, vrDetail } from '../testing/vr';
import { vrViewOf } from '../testing/vrPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunPage } = await import('./VrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('VrRunPage broker', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let brokerRoute: Route;
  let detailReads = 0;

  async function mount(broker: RunBrokerDto | null, detail: VrRunDetailDto = VR_DETAIL, initialTab?: 'pending') {
    brokerRoute = runBrokerRoute(5, broker);
    calls = installFetchStub([
      { method: 'POST', url: '/api/runs/5/broker/asks/', json: { answered: 'now', route: 'run', runId: 5 } },
      brokerRoute,
      splitRoute(5),
      { url: '/pending/view', json: vrViewOf(VR_PENDING) },
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/cash', json: [] },
      {
        url: '/api/vr/runs/5',
        get json() {
          detailReads += 1;
          return detail;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(VrRunPage, { id: 5, initialTab })));
    await flush();
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('an account run shows the Broker panel and no Upload button', async () => {
    await mount(runBroker({ orders: [brokerOrder()] }), vrDetail({ cycleDrift: { expectedShares: 179, openShares: 176 } }));
    const panel = byId('brokerPanel')!;
    expect(panel.textContent).toContain('Main US · Meritz · ****7801');
    expect(panel.textContent).toContain('Buy 3 sh LOC $20.00 · filled 3 · filled · by you');
    expect(byId('uploadScreenshot')).toBeNull();
    // The other header buttons stay.
    expect(buttonByText('Settings')).not.toBeNull();
    // The panel is the card right under the drift note, above the summary.
    const card = byId('vrCycleDrift')!.nextElementSibling!;
    expect(card.contains(panel)).toBe(true);
    expect(card.nextElementSibling!.contains(byId('vrSummary'))).toBe(true);
  });

  it('an mPOP run shows no panel and keeps Upload', async () => {
    await mount(null);
    expect(byId('brokerPanel')).toBeNull();
    expect(byId('uploadScreenshot')!.textContent).toBe('Upload screenshot');
  });

  it('answering an ask reads the broker, the run and the open Pending tab again', async () => {
    await mount(runBroker({ asks: [brokerAsk()] }), VR_DETAIL, 'pending');
    const brokerGets = countGets('/api/runs/5/broker');
    const pendingGets = countGets('/pending/view');
    const detailBefore = detailReads;
    brokerRoute.json = { broker: runBroker() };
    await act(async () => byId('brokerAskRun-42')!.click());
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/5/broker/asks/42', body: { to: 'run' } }]);
    expect(brokerGets()).toBe(1);
    expect(pendingGets()).toBe(1);
    expect(detailReads).toBe(detailBefore + 1);
    expect(byId('brokerAsks')).toBeNull();
    expect(byId('brokerPanel')).not.toBeNull();
  });
});
