// VrPendingPanel: the Confirm all preview (the rows it books, the fills it replaces, what it leaves), its Confirm and Cancel, and the
// whole-press refusals. react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { VR_FILLS, VR_PENDING } from '../../testing/vr';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { confirmAll, list, previewAll } from '../../testing/vrPendingStale';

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

const PREVIEW = {
  book: [VR_PENDING[0]!, VR_PENDING[1]!],
  replace: [VR_FILLS[0]!],
  skippedUndated: 1,
  skippedOutsideCycle: 2,
  skippedSuperseded: 3,
  skippedFuture: 4,
  skippedMarked: 5,
};
const RESULT = { confirmed: 2, replaced: 1, skippedUndated: 1, skippedOutsideCycle: 2, skippedSuperseded: 3, skippedFuture: 0, skippedMarked: 6 };

// The routes are shared with other test files: put them back as found.
const FOUND = { preview: previewAll.json, confirmAll: confirmAll.json };

describe('VrPendingPanel Confirm all preview', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const panelError = () => text('vrPendingPanelError');

  beforeEach(async () => {
    previewAll.status = 200;
    previewAll.json = PREVIEW;
    confirmAll.status = 200;
    confirmAll.json = RESULT;
    list.json = VR_PENDING;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      previewAll,
      confirmAll,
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
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  });

  afterEach(() => {
    previewAll.status = 200;
    previewAll.json = FOUND.preview;
    confirmAll.status = 200;
    confirmAll.json = FOUND.confirmAll;
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Confirm all opens a preview listing the rows and the fills it replaces; Cancel sends nothing', async () => {
    await h.clickId('vrPendingConfirmAll');
    expect(calls).toHaveLength(0);
    expect(h.dialogOpen()).toBe(true);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Confirm all: review before booking');
    const books = [...document.querySelectorAll('[data-testid^="vrConfirmAllBookRow-"]')].map((e) => e.textContent);
    expect(books).toEqual([
      'Buy 3 @ $44.39 on 2026-12-08 · order price $44.39',
      'Buy 3 @ $44.40 on 2026-12-08 · possible duplicate of a fill at $44.39 (booked, waiting or rejected)',
    ]);
    const replaces = [...document.querySelectorAll('[data-testid^="vrConfirmAllReplaceRow-"]')].map((e) => e.textContent);
    expect(replaces).toHaveLength(1);
    expect(replaces[0]).toContain(`on ${VR_FILLS[0]!.filledOn}`);
    expect(text('vrConfirmAllReplaceNote')).toContain('The booked fills listed above will be deleted.');
    expect(text('vrConfirmAllPreviewUndated')).toBe('Rows without a date from the screenshot, left to decide one by one: 1.');
    expect(text('vrConfirmAllPreviewOutsideCycle')).toBe("Rows dated before the current cycle's start, left waiting: 2.");
    expect(text('vrConfirmAllPreviewSuperseded')).toBe('Rows of an older screenshot for a day and side that a newer screenshot covers, left waiting: 3.');
    expect(text('vrConfirmAllPreviewFuture')).toBe('Rows dated after today, left waiting: 4.');
    expect(text('vrConfirmAllPreviewMarked')).toBe('Rows marked as the same fill on another day or as an impossible price, or repeating another row of their screenshot, left waiting: 5. The booked fills of their day and side are replaced without them.');

    await h.clickId('vrConfirmAllCancel');
    expect(h.dialogOpen()).toBe(false);
    expect(calls).toHaveLength(0);
    expect(byId('vrConfirmAllSummary')).toBeNull();
  });

  it('a row that will be booked shows what its mark cites', async () => {
    const marked = { ...VR_PENDING[1]!, dupOf: { price: '443900', kind: 'twin' as const, on: '2026-12-08', shares: 3, orderPrice: null } };
    previewAll.json = { ...PREVIEW, book: [VR_PENDING[0]!, marked] };
    await h.clickId('vrPendingConfirmAll');
    expect(text('vrConfirmAllBookRow-32')).toBe('Buy 3 @ $44.40 on 2026-12-08 · possible duplicate of another row of this screenshot: 3 @ $44.39');
  });

  it('Escape closes the preview and sends nothing', async () => {
    await h.clickId('vrPendingConfirmAll');
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('shows a skipped count only when it is above 0, and no replace block when nothing is replaced', async () => {
    previewAll.json = { ...PREVIEW, replace: [], skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 };
    await h.clickId('vrPendingConfirmAll');
    for (const id of ['Undated', 'OutsideCycle', 'Superseded', 'Future', 'Marked']) expect(byId(`vrConfirmAllPreview${id}`)).toBeNull();
    expect(byId('vrConfirmAllReplaces')).toBeNull();
    expect(byId('vrConfirmAllReplaceNote')).toBeNull();
    expect(byId('vrConfirmAllBookRow-31')).not.toBeNull();
  });

  it('confirming the preview posts seen ids and shows confirmed and replaced', async () => {
    const before = gets;
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/vr/runs/5/pending/confirm-all', body: { seen: { rowIds: [31, 32], replaceFillIds: [VR_FILLS[0]!.id] } } },
    ]);
    expect(h.dialogOpen()).toBe(false);
    expect(text('vrConfirmAllBooked')).toBe('Booked: 2.');
    expect(text('vrConfirmAllReplaced')).toBe('Replaced: 1.');
    expect(text('vrConfirmAllLeftUndated')).toBe('Rows without a date from the screenshot, left to decide one by one: 1.');
    expect(text('vrConfirmAllOutsideCycle')).toBe("Rows dated before the current cycle's start, left waiting: 2.");
    expect(text('vrConfirmAllSuperseded')).toBe('Rows of an older screenshot for a day and side that a newer screenshot covers, left waiting: 3.');
    expect(byId('vrConfirmAllFuture')).toBeNull();
    expect(text('vrConfirmAllMarked')).toBe('Rows marked as the same fill on another day or as an impossible price, or repeating another row of their screenshot, left waiting: 6. The booked fills of their day and side are replaced without them.');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('shows no Replaced line when nothing was replaced', async () => {
    confirmAll.json = { ...RESULT, replaced: 0 };
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(byId('vrConfirmAllReplaced')).toBeNull();
  });

  it('an empty book disables Confirm and says there is nothing to book', async () => {
    previewAll.json = { ...PREVIEW, book: [], replace: [] };
    await h.clickId('vrPendingConfirmAll');
    expect(text('vrConfirmAllNothing')).toBe('Nothing to book: none of the waiting fills can be booked by Confirm all.');
    expect(btn('vrConfirmAllConfirm').disabled).toBe(true);
    await h.clickId('vrConfirmAllCancel');
    expect(calls).toHaveLength(0);
  });

  it('sends one request however often Confirm is pressed, and cannot be cancelled meanwhile', async () => {
    await h.clickId('vrPendingConfirmAll');
    const held = holdNext('POST', '/confirm-all');
    await act(async () => {
      btn('vrConfirmAllConfirm').click();
    });
    expect(btn('vrConfirmAllConfirm').disabled).toBe(true);
    expect(btn('vrConfirmAllCancel').disabled).toBe(true);
    await act(async () => {
      btn('vrConfirmAllConfirm').click();
    });
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(true);
    await act(async () => held.release());
    await h.flush();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('a 409 vr-pending-changed closes the preview, re-reads and words why, without the maybe-booked line', async () => {
    confirmAll.status = 409;
    confirmAll.json = { error: 'vr-pending-changed' };
    list.json = VR_PENDING.filter((r) => r.id !== 31);
    const before = gets;
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(h.dialogOpen()).toBe(false);
    expect(panelError()).toBe(
      'The waiting fills changed since you last looked (a new screenshot, an edit or a fill typed in). Nothing was booked. Review the list below and try again.',
    );
    expect(panelError()).not.toContain('may have been booked');
    expect(byId('vrConfirmAllSummary')).toBeNull();
    expect(gets).toBe(before + 1);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(changed).toBe(1);
  });

  it('a split hold refusal is worded alone, without the maybe-booked line', async () => {
    confirmAll.status = 409;
    confirmAll.json = { error: 'split-held' };
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(panelError()).toBe('The run is held for a split. Answer the split first.');
  });

  it('a 422 refusal is worded alone, without the maybe-booked line', async () => {
    confirmAll.status = 422;
    confirmAll.json = { error: 'vr-negative-shares' };
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(panelError()).toBe('This change would leave the run with fewer than 0 shares. Check the sells that come after it.');
  });

  it('a server failure or a lost answer keeps the maybe-booked line', async () => {
    confirmAll.status = 500;
    confirmAll.json = { error: 'boom' };
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(panelError()).toContain('The press may have been booked before the answer was lost. Check the list below.');
    expect(h.dialogOpen()).toBe(false);

    confirmAll.status = 200;
    goOffline('POST', '/confirm-all');
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(panelError()).toContain('The press may have been booked before the answer was lost. Check the list below.');
  });

  it('a failed preview shows the reason with no dialog and posts nothing', async () => {
    previewAll.status = 409;
    previewAll.json = { error: 'run-closed' };
    await h.clickId('vrPendingConfirmAll');
    expect(h.dialogOpen()).toBe(false);
    expect(panelError()).toBe('This run is closed: its books can no longer be changed.');
    expect(calls).toHaveLength(0);
  });

  it('a failed preview clears the summary of the press before it, so the old "Booked" line does not sit beside the new error', async () => {
    await h.clickId('vrPendingConfirmAll');
    await h.clickId('vrConfirmAllConfirm');
    expect(text('vrConfirmAllBooked')).toBe('Booked: 2.');
    previewAll.status = 409;
    previewAll.json = { error: 'run-closed' };
    await h.clickId('vrPendingConfirmAll');
    expect(panelError()).toBe('This run is closed: its books can no longer be changed.');
    expect(byId('vrConfirmAllSummary')).toBeNull();
    expect(byId('vrConfirmAllBooked')).toBeNull();
  });
});
