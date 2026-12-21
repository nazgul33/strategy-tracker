// IbRunPage: the Broker panel of an account run, which has no screenshot upload; an mPOP run is as before.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../api.ib.types';
import type { RunBrokerDto } from '../api.runBroker.types';
import { buttonByText, byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { IB_DETAIL, ibDetail, ibRunDetail } from '../testing/ib';
import { ibViewOf } from '../testing/ibPending';
import { brokerAsk, brokerOrder, runBroker, runBrokerRoute } from '../testing/runBroker';
import { countGets } from '../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbRunPage broker', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let brokerRoute: Route;
  let detailBody: IbRunDetailDto;
  let detailReads = 0;

  async function mount(broker: RunBrokerDto | null, detail: IbRunDetailDto = IB_DETAIL, initialTab?: 'pending') {
    brokerRoute = runBrokerRoute(5, broker);
    detailBody = detail;
    calls = installFetchStub([
      { method: 'POST', url: '/api/runs/5/broker/asks/', json: { answered: 'now', route: 'run', runId: 5 } },
      brokerRoute,
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/pending/view', json: ibViewOf([]) },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
          detailReads += 1;
          return detailBody;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbRunPage, { id: 5, initialTab })));
    await flush();
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('an account run shows the Broker panel and no Upload button', async () => {
    await mount(runBroker({ orders: [brokerOrder()] }), ibDetail({ waitingCount: 2 }));
    const panel = byId('brokerPanel')!;
    expect(panel.textContent).toContain('Main US · Meritz · ****7801');
    expect(panel.textContent).toContain('Buy 3 sh LOC $20.00 · filled 3 · filled · by you');
    expect(byId('uploadScreenshot')).toBeNull();
    // The other header buttons stay.
    expect(buttonByText('Settings')).not.toBeNull();
    expect(buttonByText('Pause')).not.toBeNull();
    // The panel is the card right under the banners, above the summary.
    const card = byId('ibWaitingBanner')!.nextElementSibling!;
    expect(card.contains(panel)).toBe(true);
    expect(card.nextElementSibling!.contains(byId('ibSummary'))).toBe(true);
  });

  it('a closed account run still shows its panel, and no Upload', async () => {
    await mount(runBroker(), ibRunDetail({ status: 'closed', closedOn: '2026-12-18' }));
    expect(byId('brokerPanel')!.textContent).toContain('Main US · Meritz · ****7801');
    expect(byId('uploadScreenshot')).toBeNull();
  });

  it('an mPOP run shows no panel and keeps Upload', async () => {
    await mount(null);
    expect(byId('brokerPanel')).toBeNull();
    expect(byId('uploadScreenshot')!.textContent).toBe('Upload screenshot');
    expect(byId('uploadScreenshot')!.nextElementSibling!.textContent).toBe('Settings');
  });

  it('answering an ask reads the broker, the run and the open Pending tab again', async () => {
    await mount(runBroker({ asks: [brokerAsk()] }), IB_DETAIL, 'pending');
    const brokerGets = countGets('/api/runs/5/broker');
    const viewGets = countGets('/api/ib/runs/5/pending/view');
    const detailBefore = detailReads;
    brokerRoute.json = { broker: runBroker() };
    detailBody = ibDetail({ waitingCount: 2 });
    await act(async () => byId('brokerAskRun-42')!.click());
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/5/broker/asks/42', body: { to: 'run' } }]);
    expect(brokerGets()).toBe(1);
    expect(viewGets()).toBe(1);
    expect(detailReads).toBe(detailBefore + 1);
    expect(byId('ibTab-pending')!.textContent).toBe('Pending 2');
    expect(byId('brokerAsks')).toBeNull();
    expect(byId('brokerPanel')).not.toBeNull();
  });
});
