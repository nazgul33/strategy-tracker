// IbRunPage: Resend logs a row, so the open Cycles tab reads its cycles again.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL } from '../testing/ib';
import { ibFixed } from '../testing/ibOrdersPanel';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');
const { LangProvider } = await import('../i18n');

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

describe('IbRunPage cycles after a resend', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let urls: string[];
  const cycleReads = () => urls.filter((u) => u === '/api/ib/runs/5/cycles').length;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    urls = [];
    installFetchStub([
      { url: '/api/ib/runs/5/cycles', json: [] },
      { method: 'POST', url: '/api/ib/runs/5/resend', json: { logId: 31, sent: true, delivered: true } },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      { url: '/api/ib/runs/5', json: { ...IB_DETAIL, fixed: ibFixed() } },
    ]);
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return stub(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('the Cycles tab reads again after the orders panel changed something', async () => {
    await act(async () => root.render(d(LangProvider, null, d(IbRunPage, { id: 5 }))));
    await h.flush();
    await h.click('Cycles');
    const before = cycleReads();
    await h.click('Resend to Telegram');
    expect(cycleReads()).toBe(before + 1);
  });
});
