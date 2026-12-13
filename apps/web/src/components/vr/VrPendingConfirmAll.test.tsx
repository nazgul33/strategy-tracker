// VrPendingPanel: Confirm all and its summary (booked, rows left to decide one by one); the preview is in VrPendingConfirmAllPreview.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { previewAll } from '../../testing/vrPendingStale';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_FILLS, VR_PENDING } from '../../testing/vr';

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

const RESULT = { confirmed: 1, replaced: 1, skippedUndated: 1, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 };

const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: RESULT as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50 } as unknown };
const list = { url: '/pending', status: 200, json: VR_PENDING as unknown };

describe('VrPendingPanel confirm all', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;

  beforeEach(async () => {
    confirmAll.status = 200;
    confirmAll.json = RESULT;
    confirm.status = 201;
    list.json = VR_PENDING;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      previewAll,
      confirmAll,
      confirm,
      {
        url: '/pending',
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })),
    );
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('reads the preview, posts its ids as seen, shows the numbers, then re-reads', async () => {
    previewAll.json = { book: [VR_PENDING[0]!, VR_PENDING[1]!], replace: [VR_FILLS[0]!], skippedUndated: 1, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 };
    list.json = VR_PENDING.filter((r) => r.id === 32 || r.id === 33 || r.id === 34);
    const before = gets;
    await h.confirmAll();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      method: 'POST',
      url: '/api/vr/runs/5/pending/confirm-all',
      body: { seen: { rowIds: [31, 32], replaceFillIds: [VR_FILLS[0]!.id] } },
    });
    expect(text('vrConfirmAllBooked')).toBe('Booked: 1.');
    expect(text('vrConfirmAllLeftUndated')).toBe('Rows without a date from the screenshot, left to decide one by one: 1.');
    expect(byId('vrConfirmAllRefused')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('a left-to-decide line with 0 is not shown', async () => {
    confirmAll.json = { ...RESULT, confirmed: 4, skippedUndated: 2 };
    await h.confirmAll();
    expect(text('vrConfirmAllBooked')).toBe('Booked: 4.');
    expect(text('vrConfirmAllLeftUndated')).toBe('Rows without a date from the screenshot, left to decide one by one: 2.');
    confirmAll.json = { ...RESULT, skippedUndated: 0 };
    await h.confirmAll();
    expect(byId('vrConfirmAllLeftUndated')).toBeNull();
  });

  it('keeps the summary above the empty note when everything was booked', async () => {
    confirmAll.json = { ...RESULT, confirmed: 4, skippedUndated: 0 };
    list.json = [];
    await h.confirmAll();
    expect(container.textContent).toContain('No screenshot fills are waiting.');
    expect(text('vrConfirmAllBooked')).toBe('Booked: 4.');
    const summary = byId('vrConfirmAllSummary')!;
    const empty = [...container.querySelectorAll('div')].find((e) => e.textContent === 'No screenshot fills are waiting.')!;
    expect(summary.compareDocumentPosition(empty) & 4).toBe(4);
  });

  it('shows the server text when the request fails, with no summary; the list is re-read and the change reported', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    const before = gets;
    await h.confirmAll();
    expect(byId('vrConfirmAllSummary')).toBeNull();
    expect(text('vrPendingPanelError')).toBe(
      'The server had a problem (boom). Try again; if it keeps failing, check the server log. The press may have been booked before the answer was lost. Check the list below.',
    );
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
  });

  it('Confirm all then Cancel keeps the earlier summary and panel error', async () => {
    await h.confirmAll();
    expect(byId('vrConfirmAllSummary')).not.toBeNull();
    await h.clickId('vrPendingConfirmAll');
    await h.click('Cancel');
    expect(byId('vrConfirmAllSummary')).not.toBeNull();
  });

  it('a failed press, then Confirm all and Cancel: the panel error survives and the dialog is closed', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    await h.confirmAll();
    const failure = text('vrPendingPanelError');
    expect(failure).toContain('The server had a problem (boom).');
    await h.clickId('vrPendingConfirmAll');
    expect(h.dialogOpen()).toBe(true);
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(text('vrPendingPanelError')).toBe(failure);
    expect(byId('vrConfirmAllSummary')).toBeNull();
  });

  it('a row action after the summary clears it', async () => {
    await h.confirmAll();
    expect(byId('vrConfirmAllSummary')).not.toBeNull();
    await h.clickId('vrPendingConfirm-31');
    expect(byId('vrConfirmAllSummary')).toBeNull();
  });

  it('a new Confirm all replaces the failure note of the last one', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    await h.confirmAll();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    confirmAll.status = 200;
    confirmAll.json = RESULT;
    await h.confirmAll();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(byId('vrConfirmAllSummary')).not.toBeNull();
  });
});
