// VrPendingPanel: a single Confirm sends the mark it showed (the server refuses when it changed), and a closed run offers only Reject.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { VR_PENDING } from '../../testing/vr';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { confirm, list, previewAll, reject } from '../../testing/vrPendingStale';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');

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

describe('VrPendingPanel guards', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const mount = async (closed?: boolean) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => {}, closed })));
    await h.flush();
  };

  beforeEach(() => {
    confirm.status = 201;
    confirm.json = { fillId: 50 };
    list.status = 200;
    list.json = VR_PENDING;
    calls = installFetchStub([previewAll, confirm, reject, list]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a single confirm sends seen.marked', async () => {
    await mount();
    await h.clickId('vrPendingConfirm-31');
    expect(calls[0]).toEqual({ method: 'POST', url: '/api/vr/runs/5/pending/31/confirm', body: { seen: { marked: false } } });
    calls.reset();
    await h.clickId('vrPendingConfirm-32');
    expect(calls[0]).toEqual({ method: 'POST', url: '/api/vr/runs/5/pending/32/confirm', body: { seen: { marked: true } } });
  });

  it('a single confirm refused as changed words why in the panel and re-reads the list', async () => {
    await mount();
    confirm.status = 409;
    confirm.json = { error: 'vr-pending-changed' };
    list.json = VR_PENDING.filter((r) => r.id !== 32);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
    await h.clickId('vrPendingConfirm-32');
    expect(byId('vrPendingPanelError')?.textContent).toContain('Nothing was booked.');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('a closed run shows only Reject', async () => {
    await mount(true);
    expect(byId('vrPendingConfirmAll')).toBeNull();
    for (const id of [31, 32, 33, 34]) {
      expect(byId(`vrPendingEdit-${id}`)).toBeNull();
      expect(byId(`vrPendingConfirm-${id}`)).toBeNull();
      expect(byId(`vrPendingReject-${id}`)).not.toBeNull();
    }
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(calls[0]).toEqual({ method: 'POST', url: '/api/vr/runs/5/pending/31/reject', body: {} });
  });

  it('an open run shows every button', async () => {
    await mount(false);
    expect(byId('vrPendingConfirmAll')).not.toBeNull();
    expect(byId('vrPendingEdit-31')).not.toBeNull();
    expect(byId('vrPendingConfirm-31')).not.toBeNull();
  });
});
