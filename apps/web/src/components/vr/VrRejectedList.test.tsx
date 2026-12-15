// VrPendingPanel's collapsible Rejected list: read when opened, "Back to waiting", the re-reads, a closed run.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING, VR_REJECTED } from '../../testing/vr';
import { vrViewOf } from '../../testing/vrPending';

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

const rejected = { status: 200, json: VR_REJECTED as unknown };
const restore = { method: 'POST' as const, url: '/restore', status: 204, json: undefined as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
const list = { status: 200, json: vrViewOf(VR_PENDING) as unknown };

describe('the Rejected list of the Pending tab', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let rejectedReads = 0;
  let waitingReads = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const bodyRows = () =>
    [...(byId('vrRejectedBody')?.querySelectorAll('tbody tr') ?? [])].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));

  const mount = async (closed = false) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), closed })));
    await h.flush();
  };

  beforeEach(async () => {
    rejected.status = 200;
    rejected.json = VR_REJECTED;
    restore.status = 204;
    restore.json = undefined;
    list.json = vrViewOf(VR_PENDING);
    list.status = 200;
    changed = 0;
    rejectedReads = 0;
    waitingReads = 0;
    calls = installFetchStub([
      restore,
      reject,
      {
        url: '/pending/rejected',
        get status() {
          return rejected.status;
        },
        get json() {
          rejectedReads += 1;
          return rejected.json;
        },
      },
      {
        url: '/pending',
        get status() {
          return list.status;
        },
        get json() {
          waitingReads += 1;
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

  it('is collapsed and reads nothing until it is opened', () => {
    expect(btn('vrRejectedToggle').getAttribute('aria-expanded')).toBe('false');
    expect(byId('vrRejectedBody')).toBeNull();
    expect(rejectedReads).toBe(0);
  });

  it('opens to the rejected rows with their figures and a Back to waiting button each', async () => {
    await h.clickId('vrRejectedToggle');
    expect(btn('vrRejectedToggle').getAttribute('aria-expanded')).toBe('true');
    expect(rejectedReads).toBe(1);
    expect(bodyRows().map((r) => r.slice(0, 6))).toEqual([
      ['2026-12-09', 'Buy', '3', '$44.39', '$44.39', 'auto'],
      ['2026-12-08', 'Sell', '2', '$61.10', '', '$0.09'],
    ]);
    expect(btn('vrRestore-41').textContent).toBe('Back to waiting');
    expect(btn('vrRestore-41').getAttribute('aria-label')).toBe('Back to waiting: Buy 3 @ $44.39 on 2026-12-09');
    await h.clickId('vrRejectedToggle');
    expect(byId('vrRejectedBody')).toBeNull();
  });

  it('says so when nothing was rejected', async () => {
    rejected.json = [];
    await h.clickId('vrRejectedToggle');
    expect(byId('vrRejectedBody')!.textContent).toContain('No rejected fills.');
    expect(byId('vrRejectedBody')!.querySelector('table')).toBeNull();
  });

  it('Back to waiting posts the restore, reads both lists again and tells the run page', async () => {
    await h.clickId('vrRejectedToggle');
    const before = { waiting: waitingReads, rejected: rejectedReads };
    rejected.json = [VR_REJECTED[1]!];
    await h.clickId('vrRestore-41');
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/41/restore']);
    expect(waitingReads).toBe(before.waiting + 1);
    expect(rejectedReads).toBe(before.rejected + 1);
    expect(changed).toBe(1);
    expect(bodyRows()).toHaveLength(1);
    expect(byId('vrRestore-41')).toBeNull();
  });

  it('a row rejected in the panel shows in the open list', async () => {
    await h.clickId('vrRejectedToggle');
    rejected.json = [...VR_REJECTED, { ...VR_REJECTED[0]!, id: 31 }];
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(bodyRows()).toHaveLength(3);
  });

  it('a restore that fails is worded above the table and both lists are read again', async () => {
    await h.clickId('vrRejectedToggle');
    const before = { waiting: waitingReads, rejected: rejectedReads };
    restore.status = 409;
    restore.json = { error: 'vr-not-rejected' };
    rejected.json = [VR_REJECTED[1]!];
    await h.clickId('vrRestore-41');
    expect(byId('vrPendingPanelError')!.textContent).toBe('This fill is no longer rejected: it was already brought back.');
    expect(waitingReads).toBe(before.waiting + 1);
    expect(rejectedReads).toBe(before.rejected + 1);
    expect(bodyRows()).toHaveLength(1);
  });

  it('the Rejected list is read again even when the waiting list cannot be read again', async () => {
    await h.clickId('vrRejectedToggle');
    const before = rejectedReads;
    restore.status = 409;
    restore.json = { error: 'vr-not-rejected' };
    rejected.json = [VR_REJECTED[1]!];
    list.status = 500;
    list.json = { error: 'boom' };
    await h.clickId('vrRestore-41');
    expect(rejectedReads).toBe(before + 1);
    expect(bodyRows()).toHaveLength(1);
  });

  it('a list that cannot be read shows its error with Retry', async () => {
    rejected.status = 500;
    rejected.json = { error: 'boom' };
    await h.clickId('vrRejectedToggle');
    expect(byId('vrRejectedBody')).toBeNull();
    expect(container.textContent).toContain('The server had a problem (boom)');
    rejected.status = 200;
    rejected.json = VR_REJECTED;
    await h.click('Retry');
    expect(bodyRows()).toHaveLength(2);
  });

  it('a closed run lists the rows without the button and says why', async () => {
    await mount(true);
    await h.clickId('vrRejectedToggle');
    expect(bodyRows()).toHaveLength(2);
    expect(byId('vrRestore-41')).toBeNull();
    expect(byId('vrRejectedClosed')!.textContent).toBe('Run closed: a rejected fill cannot be brought back.');
  });
});
