// VrPendingPanel: requests that fail and the panel resting until the view is read again: a reject, a press whose answer is lost, a read
// of the view that fails. The dialogs are in VrPendingPanelDialog.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING } from '../../testing/vr';
import { vrViewOf } from '../../testing/vrPending';
import { NOT_PENDING, SERVER_ERROR, OFFLINE, press, reject, resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';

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

const BUY = '2026-12-08:buy';
const MAYBE = 'Some of it may have been booked.';

describe('VrPendingPanel after a request that was not simply refused', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const box = (group: string, key: string) => elementByTestId(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
  const lines = () => [...container.querySelectorAll('[data-testid^="vrReviewLine-"]')].map((el) => el.getAttribute('data-testid')!.split('#')[1]);
  const rests = (id: string) => btn(id).closest('fieldset')!.disabled;
  const panelError = () => byId('vrPendingPanelError')?.textContent ?? null;

  const mount = async (refreshKey?: number) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), refreshKey })));
    await h.flush();
  };

  beforeEach(async () => {
    resetVrTabRoutes();
    changed = 0;
    calls = installFetchStub(vrTabRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a Reject answered vr-not-pending words it for the panel, reads again, drops the row and reports the change', async () => {
    reject.status = 409;
    reject.json = { error: 'vr-not-pending' };
    view.body = vrViewOf(VR_PENDING.filter((r) => r.id !== 32));
    const before = view.gets;
    await h.clickId('vrPendingReject-32');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(panelError()).toBe(NOT_PENDING);
    expect(byId('vrPendingPanelError')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(view.gets).toBe(before + 1);
    expect(lines()).toEqual(['L31', 'L33', 'L34']);
    expect(changed).toBe(1);
  });

  it('a Reject answered 500 shows the panel message, reads again and reports the change', async () => {
    reject.status = 500;
    reject.json = { error: 'boom' };
    const before = view.gets;
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP);
    expect(panelError()).toBe(SERVER_ERROR);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('a Reject that never got an answer shows the panel message, reads again and reports the change', async () => {
    goOffline('POST', '/reject');
    const before = view.gets;
    await h.clickId('vrPendingReject-33');
    expect(panelError()).toBe(OFFLINE);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('the next action clears the panel message, and so does a press', async () => {
    reject.status = 500;
    reject.json = { error: 'boom' };
    await h.clickId('vrPendingReject-33');
    expect(panelError()).not.toBeNull();
    reject.status = 204;
    reject.json = undefined;
    await h.clickId('vrPendingReject-33');
    expect(panelError()).toBeNull();

    reject.status = 500;
    reject.json = { error: 'boom' };
    await h.clickId('vrPendingReject-33');
    expect(panelError()).not.toBeNull();
    await h.confirmChecked();
    expect(panelError()).toBeNull();
  });

  it('two clicks before the page has drawn the first send one request', async () => {
    await act(async () => {
      btn('vrPendingReject-33').click();
      btn('vrPendingReject-33').click();
    });
    await h.flush();
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/reject'))).toHaveLength(1);
  });

  it('while a re-read started by refreshKey runs, every box, row link and the press rest', async () => {
    await mount(0);
    const held = holdNext('GET', '/pending/view');
    await mount(1);
    for (const id of [31, 32, 33, 34]) for (const kind of ['Reject', 'Edit']) expect(rests(`vrPending${kind}-${id}`)).toBe(true);
    expect(box(BUY, 'L31').disabled).toBe(true);
    expect(btn('vrReviewConfirm').disabled).toBe(true);
    await act(async () => held.release());
    await h.flush();
    expect(rests('vrPendingEdit-32')).toBe(false);
    expect(box(BUY, 'L31').disabled).toBe(false);
    expect(btn('vrReviewConfirm').disabled).toBe(false);
  });

  it('a re-read that fails keeps the view at rest under the error, and Retry brings it back with its ticks', async () => {
    await act(async () => box(BUY, 'L32').click());
    view.status = 500;
    view.body = { error: 'boom' };
    await mount(1);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(SERVER_ERROR);
    expect(lines()).toHaveLength(4);
    expect(box(BUY, 'L31').disabled).toBe(true);
    expect(btn('vrReviewConfirm').disabled).toBe(true);
    view.status = 200;
    view.body = vrViewOf(VR_PENDING);
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(box(BUY, 'L32').disabled).toBe(false);
    expect(box(BUY, 'L32').checked).toBe(true);
    expect(btn('vrReviewConfirm').disabled).toBe(false);
  });

  it('a first read that fails shows the error with Retry over the Rejected and Set aside lists; Retry brings the view', async () => {
    act(() => root.unmount());
    root = createRoot(container);
    view.status = 500;
    await mount();
    expect(byId('vrPendingRunError-5')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('vrRejectedToggle')).not.toBeNull();
    expect(byId('vrSetAsideToggle')).not.toBeNull();
    expect(byId('vrReview')).toBeNull();
    view.status = 200;
    await h.click('Retry');
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(lines().length).toBeGreaterThan(0);
  });

  it('a press answered 500 says some of it may have been booked, reads the view again and reports the change', async () => {
    press.status = 500;
    press.json = { error: 'boom' };
    view.body = vrViewOf(VR_PENDING.filter((r) => r.id !== 31));
    const before = view.gets;
    await h.confirmChecked();
    expect(byId('confirmCheckedRunError-5')!.textContent).toBe(`${SERVER_ERROR} ${MAYBE}`);
    expect(view.gets).toBe(before + 1);
    expect(lines()).toEqual(['L32', 'L33', 'L34']);
    expect(changed).toBe(1);
  });

  it('a press that never got an answer says the same', async () => {
    goOffline('POST', '/pending/confirm-checked');
    const before = view.gets;
    await h.confirmChecked();
    expect(byId('confirmCheckedRunError-5')!.textContent).toBe(`${OFFLINE} ${MAYBE}`);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('a failed press whose re-read also fails keeps its warning beside the read error and Retry', async () => {
    press.status = 500;
    press.json = { error: 'boom' };
    view.status = 500;
    view.body = { error: 'boom' };
    await h.confirmChecked();
    expect(byId('confirmCheckedRunError-5')!.textContent).toBe(`${SERVER_ERROR} ${MAYBE}`);
    expect(h.findButton('Retry')).toBeDefined();
    expect(btn('vrReviewConfirm').disabled).toBe(true);
    view.status = 200;
    view.body = vrViewOf(VR_PENDING);
    await h.click('Retry');
    expect(h.findButton('Retry')).toBeUndefined();
    expect(byId('confirmCheckedRunError-5')!.textContent).toBe(`${SERVER_ERROR} ${MAYBE}`);
    expect(btn('vrReviewConfirm').disabled).toBe(false);
  });
});
