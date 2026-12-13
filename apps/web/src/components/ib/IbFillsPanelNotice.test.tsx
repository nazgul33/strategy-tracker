// IbFillsPanel: an add that booked the day's other fills and left the cycle running says so above the list.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import { IB_CYCLES, IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillsPanel } = await import('./IbFillsPanel');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };

describe('IbFillsPanel notice', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const notice = () => document.querySelector('[data-testid="ibFillsNotice"]');
  const add = async () => {
    await h.clickId('ibAddFill');
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
  };

  beforeEach(async () => {
    post.json = { id: 13 };
    installFetchStub([post, { url: '/cycles', json: IB_CYCLES }, { url: '/fills', json: IB_FILLS }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbFillsPanel, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onChanged: () => {} })));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the notice when the booked set left the cycle running, and takes it away when the next dialog opens', async () => {
    post.json = { id: 13, alsoIds: [14], endedCycle: false };
    await add();
    expect(notice()!.textContent).toBe(en['ib.fill.alsoContinues']);
    await h.clickId('ibAddFill');
    expect(notice()).toBeNull();
  });

  it('shows nothing for a plain add or an add that ended the cycle', async () => {
    await add();
    expect(notice()).toBeNull();
    post.json = { id: 13, alsoIds: [14], endedCycle: true };
    await add();
    expect(notice()).toBeNull();
  });
});
