// VrPendingPanel's collapsible "Set aside" list: read when opened, what each fill was taken as the same as, "Bring back", the re-reads, a closed run.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING, VR_SET_ASIDE } from '../../testing/vr';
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

const aside = { status: 200, json: VR_SET_ASIDE as unknown };
const bringBack = { method: 'POST' as const, url: '/bring-back', status: 201, json: { pendingId: 70 } as unknown };
const list = { status: 200, json: vrViewOf(VR_PENDING) as unknown };

describe('the Set aside list of the Pending tab', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let asideReads = 0;
  let waitingReads = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const bodyRows = () =>
    [...(byId('vrSetAsideBody')?.querySelectorAll('tbody tr') ?? [])].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));

  const mount = async (closed = false) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), closed })));
    await h.flush();
  };

  beforeEach(async () => {
    aside.status = 200;
    aside.json = VR_SET_ASIDE;
    bringBack.status = 201;
    bringBack.json = { pendingId: 70 };
    list.status = 200;
    list.json = vrViewOf(VR_PENDING);
    changed = 0;
    asideReads = 0;
    waitingReads = 0;
    calls = installFetchStub([
      bringBack,
      {
        url: '/pending/set-aside',
        get status() {
          return aside.status;
        },
        get json() {
          asideReads += 1;
          return aside.json;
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
    expect(btn('vrSetAsideToggle').getAttribute('aria-expanded')).toBe('false');
    expect(byId('vrSetAsideBody')).toBeNull();
    expect(asideReads).toBe(0);
  });

  it('opens to the set-aside fills with their figures, what they were taken as the same as, the day and a Bring back button each', async () => {
    await h.clickId('vrSetAsideToggle');
    expect(btn('vrSetAsideToggle').textContent).toContain('Set aside');
    expect(asideReads).toBe(1);
    expect(bodyRows().map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7]])).toEqual([
      ['2026-12-08', 'Buy', '3', '$44.39', '$44.39', '$0.32', 'a booked fill: 3 @ $44.39 on 2026-12-08 (order price $44.39)', '2026-12-21'],
      ['date not in the screenshot', 'Sell', '2', '$61.10', '', 'auto', 'a waiting row: 2 @ $61.10 on 2026-12-09', '2026-12-21'],
    ]);
    expect(btn('vrBringBack-61').textContent).toBe('Bring back');
    expect(btn('vrBringBack-61').getAttribute('aria-label')).toBe('Bring back: Buy 3 @ $44.39 on 2026-12-08');
    await h.clickId('vrSetAsideToggle');
    expect(byId('vrSetAsideBody')).toBeNull();
  });

  it('a fill whose screenshot is gone shows a dash, the other links to it', async () => {
    await h.clickId('vrSetAsideToggle');
    const cells = (i: number) => [...byId('vrSetAsideBody')!.querySelectorAll('tbody tr')[i]!.querySelectorAll('td')];
    expect(cells(0)[8]!.querySelector('a')).not.toBeNull();
    expect(cells(1)[8]!.textContent).toBe('—');
  });

  it('says so when nothing is set aside', async () => {
    aside.json = [];
    await h.clickId('vrSetAsideToggle');
    expect(byId('vrSetAsideBody')!.textContent).toContain('No fills are set aside.');
    expect(byId('vrSetAsideBody')!.querySelector('table')).toBeNull();
  });

  it('Bring back posts it, reads both lists again and tells the run page', async () => {
    await h.clickId('vrSetAsideToggle');
    const before = { waiting: waitingReads, aside: asideReads };
    aside.json = [VR_SET_ASIDE[1]!];
    await h.clickId('vrBringBack-61');
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/set-aside/61/bring-back']);
    expect(waitingReads).toBe(before.waiting + 1);
    expect(asideReads).toBe(before.aside + 1);
    expect(changed).toBe(1);
    expect(bodyRows()).toHaveLength(1);
    expect(byId('vrBringBack-61')).toBeNull();
  });

  it('a bring back that fails is worded above the table and both lists are read again', async () => {
    await h.clickId('vrSetAsideToggle');
    const before = { waiting: waitingReads, aside: asideReads };
    bringBack.status = 409;
    bringBack.json = { error: 'vr-not-set-aside' };
    aside.json = [VR_SET_ASIDE[1]!];
    await h.clickId('vrBringBack-61');
    expect(byId('vrPendingPanelError')!.textContent).toBe('This fill is no longer set aside: it was already brought back, or its cycle has ended.');
    expect(waitingReads).toBe(before.waiting + 1);
    expect(asideReads).toBe(before.aside + 1);
    expect(bodyRows()).toHaveLength(1);
  });

  it('a list that cannot be read shows its error with Retry', async () => {
    aside.status = 500;
    aside.json = { error: 'boom' };
    await h.clickId('vrSetAsideToggle');
    expect(byId('vrSetAsideBody')).toBeNull();
    expect(container.textContent).toContain('The server had a problem (boom)');
    aside.status = 200;
    aside.json = VR_SET_ASIDE;
    await h.click('Retry');
    expect(bodyRows()).toHaveLength(2);
  });

  it('a closed run lists the fills without the button and says why', async () => {
    await mount(true);
    await h.clickId('vrSetAsideToggle');
    expect(bodyRows()).toHaveLength(2);
    expect(byId('vrBringBack-61')).toBeNull();
    expect(byId('vrSetAsideClosed')!.textContent).toBe('Run closed: a set-aside fill cannot be brought back.');
  });
});
