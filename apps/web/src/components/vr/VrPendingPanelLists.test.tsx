// VrPendingPanel's two collapsible lists, Rejected and Set aside: read when opened, the button that brings a fill back, the re-reads, a
// closed run.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING, VR_REJECTED, VR_SET_ASIDE } from '../../testing/vr';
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

const rejected = { status: 200, json: VR_REJECTED as unknown, reads: 0 };
const aside = { status: 200, json: VR_SET_ASIDE as unknown, reads: 0 };
const restore = { method: 'POST' as const, url: '/restore', status: 204, json: undefined as unknown };
const bringBack = { method: 'POST' as const, url: '/bring-back', status: 201, json: { pendingId: 70 } as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
const list = { status: 200, json: vrViewOf(VR_PENDING) as unknown, reads: 0 };

const listRoute = (url: string, state: typeof list) => ({
  url,
  get status() {
    return state.status;
  },
  get json() {
    state.reads += 1;
    return state.json;
  },
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let calls: FetchCalls;
let changed = 0;

const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
const tableRows = (prefix: string) => [...(byId(`${prefix}Body`)?.querySelectorAll('tbody tr') ?? [])];
const bodyRows = (prefix: string) => tableRows(prefix).map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));

const mount = async (closed = false) => {
  await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), closed })));
  await h.flush();
};

beforeEach(async () => {
  Object.assign(rejected, { status: 200, json: VR_REJECTED, reads: 0 });
  Object.assign(aside, { status: 200, json: VR_SET_ASIDE, reads: 0 });
  Object.assign(restore, { status: 204, json: undefined });
  Object.assign(bringBack, { status: 201, json: { pendingId: 70 } });
  Object.assign(list, { status: 200, json: vrViewOf(VR_PENDING), reads: 0 });
  changed = 0;
  calls = installFetchStub([
    restore,
    bringBack,
    reject,
    listRoute('/pending/rejected', rejected),
    listRoute('/pending/set-aside', aside),
    listRoute('/pending', list),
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

const LISTS = [
  {
    name: 'Rejected',
    prefix: 'vrRejected',
    state: rejected,
    stored: VR_REJECTED as readonly unknown[],
    figures: [
      ['2026-12-09', 'Buy', '3', '$44.39', '$44.39', 'auto'],
      ['2026-12-08', 'Sell', '2', '$61.10', '', '$0.09'],
    ],
    button: { id: 'vrRestore-41', text: 'Back to waiting', label: 'Back to waiting: Buy 3 @ $44.39 on 2026-12-09' },
    write: {
      route: restore,
      url: '/api/vr/runs/5/pending/41/restore',
      code: 'vr-not-rejected',
      words: 'This fill is no longer rejected: it was already brought back.',
    },
    empty: 'No rejected fills.',
    closed: 'Run closed: a rejected fill cannot be brought back.',
    checkOpened: () => {},
  },
  {
    name: 'Set aside',
    prefix: 'vrSetAside',
    state: aside,
    stored: VR_SET_ASIDE as readonly unknown[],
    figures: [
      ['2026-12-08', 'Buy', '3', '$44.39', '$44.39', '$0.32', 'a booked fill: 3 @ $44.39 on 2026-12-08 (order price $44.39)', '2026-12-21'],
      ['date not in the screenshot', 'Sell', '2', '$61.10', '', 'auto', 'a waiting row: 2 @ $61.10 on 2026-12-09', '2026-12-21'],
    ],
    button: { id: 'vrBringBack-61', text: 'Bring back', label: 'Bring back: Buy 3 @ $44.39 on 2026-12-08' },
    write: {
      route: bringBack,
      url: '/api/vr/runs/5/pending/set-aside/61/bring-back',
      code: 'vr-not-set-aside',
      words: 'This fill is no longer set aside: it was already brought back, or its cycle has ended.',
    },
    empty: 'No fills are set aside.',
    closed: 'Run closed: a set-aside fill cannot be brought back.',
    checkOpened: () => {
      expect(btn('vrSetAsideToggle').textContent).toContain('Set aside');
      // A fill whose screenshot is gone shows a dash, the other links to it.
      const shot = (i: number) => tableRows('vrSetAside')[i]!.querySelectorAll('td')[8]!;
      expect(shot(0).querySelector('a')).not.toBeNull();
      expect(shot(1).textContent).toBe('—');
    },
  },
];

describe.each(LISTS.map((l) => [l.name, l] as const))('the %s list of the Pending tab', (_name, L) => {
  const toggle = `${L.prefix}Toggle`;
  const body = `${L.prefix}Body`;
  const rows = () => bodyRows(L.prefix);

  it('is collapsed and reads nothing until it is opened', () => {
    expect(btn(toggle).getAttribute('aria-expanded')).toBe('false');
    expect(byId(body)).toBeNull();
    expect(L.state.reads).toBe(0);
  });

  it('opens to its rows with their figures and a button on each, and closes again', async () => {
    await h.clickId(toggle);
    expect(btn(toggle).getAttribute('aria-expanded')).toBe('true');
    expect(L.state.reads).toBe(1);
    expect(rows().map((r) => r.slice(0, L.figures[0]!.length))).toEqual(L.figures);
    expect(btn(L.button.id).textContent).toBe(L.button.text);
    expect(btn(L.button.id).getAttribute('aria-label')).toBe(L.button.label);
    L.checkOpened();
    await h.clickId(toggle);
    expect(byId(body)).toBeNull();
  });

  it('says so when the list is empty', async () => {
    L.state.json = [];
    await h.clickId(toggle);
    expect(byId(body)!.textContent).toContain(L.empty);
    expect(byId(body)!.querySelector('table')).toBeNull();
  });

  it('its button posts, reads both lists again and tells the run page', async () => {
    await h.clickId(toggle);
    const before = { waiting: list.reads, own: L.state.reads };
    L.state.json = [L.stored[1]];
    await h.clickId(L.button.id);
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual([L.write.url]);
    expect(list.reads).toBe(before.waiting + 1);
    expect(L.state.reads).toBe(before.own + 1);
    expect(changed).toBe(1);
    expect(rows()).toHaveLength(1);
    expect(byId(L.button.id)).toBeNull();
  });

  it('a write that fails is worded above the table and both lists are read again', async () => {
    await h.clickId(toggle);
    const before = { waiting: list.reads, own: L.state.reads };
    Object.assign(L.write.route, { status: 409, json: { error: L.write.code } });
    L.state.json = [L.stored[1]];
    await h.clickId(L.button.id);
    expect(byId('vrPendingPanelError')!.textContent).toBe(L.write.words);
    expect(list.reads).toBe(before.waiting + 1);
    expect(L.state.reads).toBe(before.own + 1);
    expect(rows()).toHaveLength(1);
  });

  it('a list that cannot be read shows its error with Retry', async () => {
    Object.assign(L.state, { status: 500, json: { error: 'boom' } });
    await h.clickId(toggle);
    expect(byId(body)).toBeNull();
    expect(container.textContent).toContain('The server had a problem (boom)');
    Object.assign(L.state, { status: 200, json: L.stored });
    await h.click('Retry');
    expect(rows()).toHaveLength(2);
  });

  it('a closed run lists the rows without the button and says why', async () => {
    await mount(true);
    await h.clickId(toggle);
    expect(rows()).toHaveLength(2);
    expect(byId(L.button.id)).toBeNull();
    expect(byId(`${L.prefix}Closed`)!.textContent).toBe(L.closed);
  });
});

describe('the Rejected list of the Pending tab, beside the waiting rows', () => {
  it('a row rejected in the panel shows in the open list', async () => {
    await h.clickId('vrRejectedToggle');
    rejected.json = [...VR_REJECTED, { ...VR_REJECTED[0]!, id: 31 }];
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect(bodyRows('vrRejected')).toHaveLength(3);
  });

  it('the Rejected list is read again even when the waiting list cannot be read again', async () => {
    await h.clickId('vrRejectedToggle');
    const before = rejected.reads;
    Object.assign(restore, { status: 409, json: { error: 'vr-not-rejected' } });
    rejected.json = [VR_REJECTED[1]!];
    Object.assign(list, { status: 500, json: { error: 'boom' } });
    await h.clickId('vrRestore-41');
    expect(rejected.reads).toBe(before + 1);
    expect(bodyRows('vrRejected')).toHaveLength(1);
  });
});
