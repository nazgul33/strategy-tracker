// VrPendingPanel: requests that fail for a reason other than a refusal and the panel staying busy until the list is
// re-read. A refusal (422) is covered in VrPendingPanel.test.tsx; the dialogs are in VrPendingPanelDialog.test.tsx.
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
import { NOT_PENDING, SERVER_ERROR, OFFLINE, previewAll, confirmAll, confirm, reject, put, list } from '../../testing/vrPendingStale';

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


describe('VrPendingPanel after a request that was not simply refused', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const rows = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const panelError = () => byId('vrPendingPanelError')?.textContent ?? null;

  const mount = async (refreshKey?: number) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), refreshKey })));
    await h.flush();
  };

  beforeEach(async () => {
    for (const r of [confirmAll, confirm, reject, put]) r.status = r === confirmAll ? 200 : r === confirm ? 201 : 204;
    confirmAll.json = {};
    confirm.json = { fillId: 50 };
    reject.json = undefined;
    put.json = undefined;
    list.json = VR_PENDING;
    list.status = 200;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      previewAll,
      confirmAll,
      confirm,
      reject,
      put,
      {
        url: '/pending',
        get status() {
          return list.status;
        },
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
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

  it('a Reject answered vr-not-pending words it for the panel, re-reads, drops the row and reports the change', async () => {
    reject.status = 409;
    reject.json = { error: 'vr-not-pending' };
    list.json = VR_PENDING.filter((r) => r.id !== 32);
    const before = gets;
    await h.clickId('vrPendingReject-32');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(panelError()).toBe(NOT_PENDING);
    expect(byId('vrPendingPanelError')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('vrPendingError-32')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(rows()).toHaveLength(3);
    expect(byId('vrPendingConfirm-32')).toBeNull();
    expect(changed).toBe(1);
  });

  it('a Confirm answered vr-not-pending words it for the panel, re-reads, drops the row and reports the change', async () => {
    confirm.status = 409;
    confirm.json = { error: 'vr-not-pending' };
    list.json = VR_PENDING.filter((r) => r.id !== 32);
    const before = gets;
    await h.clickId('vrPendingConfirm-32');
    expect(panelError()).toBe(NOT_PENDING);
    expect(byId('vrPendingError-32')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(rows()).toHaveLength(3);
    expect(changed).toBe(1);
  });

  it('a Confirm answered 500 shows the panel message, re-reads and reports the change', async () => {
    confirm.status = 500;
    confirm.json = { error: 'boom' };
    list.json = VR_PENDING.filter((r) => r.id !== 31);
    const before = gets;
    await h.clickId('vrPendingConfirm-31');
    expect(panelError()).toBe(SERVER_ERROR);
    expect(byId('vrPendingError-31')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(rows()).toHaveLength(3);
    expect(changed).toBe(1);
  });

  it('a Confirm that never got an answer shows the panel message, re-reads and reports the change', async () => {
    goOffline('POST', '/confirm');
    const before = gets;
    await h.clickId('vrPendingConfirm-31');
    expect(panelError()).toBe(OFFLINE);
    expect(byId('vrPendingError-31')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('a Reject answered 500 shows the panel message, re-reads and reports the change', async () => {
    reject.status = 500;
    reject.json = { error: 'boom' };
    const before = gets;
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(panelError()).toBe(SERVER_ERROR);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('a refusal (422) stays beside its row with no panel message and no re-read', async () => {
    confirm.status = 422;
    confirm.json = { error: 'vr-too-large' };
    const before = gets;
    await h.clickId('vrPendingConfirm-31');
    expect(panelError()).toBeNull();
    expect(byId('vrPendingError-31')!.getAttribute('role')).toBe('alert');
    expect(gets).toBe(before);
    expect(changed).toBe(0);
  });

  it('the next action clears the panel message', async () => {
    confirm.status = 500;
    confirm.json = { error: 'boom' };
    await h.clickId('vrPendingConfirm-31');
    expect(panelError()).not.toBeNull();
    confirm.status = 201;
    confirm.json = { fillId: 50 };
    await h.clickId('vrPendingConfirm-32');
    expect(panelError()).toBeNull();
  });

  it('a failed Confirm all says rows may have been booked, re-reads and reports the change', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    list.json = VR_PENDING.filter((r) => r.id === 33 || r.id === 34);
    const before = gets;
    await h.confirmAll();
    expect(panelError()).toBe(`${SERVER_ERROR} The press may have been booked before the answer was lost. Check the list below.`);
    expect(byId('vrConfirmAllSummary')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(rows()).toHaveLength(2);
    expect(changed).toBe(1);
  });

  it('a Confirm all that never got an answer says the same', async () => {
    goOffline('POST', '/confirm-all');
    const before = gets;
    await h.confirmAll();
    expect(panelError()).toBe(`${OFFLINE} The press may have been booked before the answer was lost. Check the list below.`);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('keeps the panel message above the empty note when the re-read list is empty', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    list.json = [];
    await h.confirmAll();
    expect(panelError()).not.toBeNull();
    expect(container.textContent).toContain('No screenshot fills are waiting.');
  });

  it('two clicks before the page has drawn the first send one request', async () => {
    await act(async () => {
      btn('vrPendingConfirm-31').click();
      btn('vrPendingConfirm-31').click();
    });
    await h.flush();
    expect(calls.filter((c) => c.method === 'POST' && c.url.endsWith('/confirm'))).toHaveLength(1);
  });

  it('while a re-read started by refreshKey runs, every row button and Confirm all are disabled', async () => {
    await mount(0);
    const held = holdNext('GET', '/pending');
    await mount(1);
    for (const id of [31, 32, 33, 34]) {
      for (const kind of ['Confirm', 'Reject', 'Edit']) expect(btn(`vrPending${kind}-${id}`).disabled).toBe(true);
    }
    expect(btn('vrPendingConfirmAll').disabled).toBe(true);
    await act(async () => held.release());
    await h.flush();
    expect(btn('vrPendingConfirm-32').disabled).toBe(false);
    expect(btn('vrPendingEdit-32').disabled).toBe(false);
    expect(btn('vrPendingConfirmAll').disabled).toBe(false);
  });

  it('a failed Confirm all whose re-read also fails shows the maybe-booked warning beside the list error and Retry', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    list.status = 500;
    list.json = { error: 'boom' };
    await h.confirmAll();
    expect(panelError()).toBe(`${SERVER_ERROR} The press may have been booked before the answer was lost. Check the list below.`);
    expect(h.findButton('Retry')).toBeDefined();
    expect(container.querySelector('table')).toBeNull();
    list.status = 200;
    list.json = VR_PENDING;
    await h.click('Retry');
    expect(rows()).toHaveLength(4);
    expect(h.findButton('Retry')).toBeUndefined();
  });
});
