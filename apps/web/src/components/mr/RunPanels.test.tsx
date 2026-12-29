import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { restoreFetch } from '../../testing/fetchStub';

GlobalRegistrator.register();
import { byId, inputByTestId, setInputValue } from '../../testing/dom';
import { FILLS, fillsStubKit } from '../../testing/mrFillsStub';

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillsPanel } = await import('./RunPanels');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { st, stubFetch, flush, button, click, openAllDays, menu } = fillsStubKit(act);

describe('MrFillsPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let mutated = 0;

  beforeEach(async () => {
    stubFetch();
    mutated = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(d(LangProvider, null, d(MrFillsPanel, { runId: 7, onMutated: () => (mutated += 1) })));
    });
    await flush();
    await openAllDays();
  });

  /** Opens the fill's menu and clicks one of its items. */
  async function choose(item: 'Edit' | 'Delete', fillId: number) {
    await menu(fillId);
    await click(document.getElementById(`fill${item}-${fillId}`)!);
  }
  const rerender = async (props: Record<string, unknown>) => {
    await act(async () => {
      root.render(d(LangProvider, null, d(MrFillsPanel, { runId: 7, onMutated: () => (mutated += 1), ...props })));
    });
    await flush();
  };
  const press = async (testId: string) => click(byId(testId)!);
  const days = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="mrDay-"]')];
  const dates = () => days().map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const openDates = () =>
    days()
      .filter((b) => b.getAttribute('aria-expanded') === 'true')
      .map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const fill = (id: number, filledOn: string, over: Record<string, unknown> = {}) => ({ ...FILLS[1]!, id, filledOn, shares: id, ...over });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    restoreFetch();
  });
  it("offers Edit and Delete in each row's menu, Delete on for each bucket's last fill only, in the menu and in the dialog", async () => {
    expect(document.body.textContent ?? '').not.toContain('No fills.');
    // One deletable fill per bucket: that bucket's newest (ids 1 and 3).
    for (const [id, deletable] of [[1, true], [2, false], [3, true]] as const) {
      await menu(id);
      expect(document.getElementById(`fillEdit-${id}`)).not.toBeNull();
      expect(document.getElementById(`fillDelete-${id}`)!.getAttribute('aria-disabled')).toBe(deletable ? null : 'true');
      await menu(id);
    }

    for (const id of [3, 1]) {
      await choose('Edit', id);
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="fillDeleteBtn"]')).not.toBeNull();
      await click(button('Cancel'));
    }
    // id 2 shares bucket 0 with the newer id 3, so the server would reject it.
    await choose('Edit', 2);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="fillDeleteBtn"]')).toBeNull();
  });

  it('edits the buy row: prefilled, PUTs the payload, fires onMutated once, unmounts', async () => {
    await choose('Edit', 2);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(inputByTestId('manualSharesInput').value).toBe('10');

    await act(async () => {
      setInputValue(inputByTestId('manualSharesInput'), '20');
    });
    await click(button('Save'));

    const put = st.calls.filter((c) => c.method === 'PUT');
    expect(put.length).toBe(1);
    expect(put[0]!.url).toContain('/api/mr/runs/7/fills/2');
    expect(put[0]!.body.qty).toBe(20);
    expect(mutated).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('deletes from the row only once confirmed: Cancel sends nothing, Delete for real sends the DELETE', async () => {
    await choose('Delete', 1);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent ?? '').toContain('(4 shares)');
    await click(button('Cancel'));
    expect(st.calls.filter((c) => c.method === 'DELETE').length).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await choose('Delete', 1);
    await click(button('Delete for real'));

    const del = st.calls.filter((c) => c.method === 'DELETE');
    expect(del.length).toBe(1);
    expect(del[0]!.url).toContain('/api/mr/runs/7/fills/1');
    expect(mutated).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('row delete rejected by the server: dialog stays open with the error, onMutated not fired', async () => {
    st.failDelete = true;
    await choose('Delete', 1);
    await click(button('Delete for real'));

    expect(st.calls.filter((c) => c.method === 'DELETE').length).toBe(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent ?? '').toContain('Only the last fill of a bucket can be deleted.');
    expect(mutated).toBe(0);
  });

  it('row delete with a nonzero delta: result modal first, OK dismisses and fires onMutated', async () => {
    st.delDelta = 80;
    await choose('Delete', 1);
    await click(button('Delete for real'));

    // Confirm modal is gone; the result modal is up with the booked adjustment.
    expect(document.body.textContent ?? '').toContain('Recalculation complete');
    expect(document.body.textContent ?? '').toContain('$0.80');
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).not.toBeNull();
    expect(mutated).toBe(0);

    await click(button('OK'));
    expect(document.body.textContent ?? '').not.toContain('Recalculation complete');
    expect(mutated).toBe(1);
  });

  it('warns about a closed bucket on the row delete and the edit dialog, and not for an open bucket', async () => {
    const warning = 'This fill belongs to a closed position. Saving re-derives all later history and may book a cash adjustment.';
    const dialogText = () => document.querySelector('[role="dialog"]')!.textContent ?? '';
    // Re-render the shared root with closed bucket 0 (fills 2 and 3 live there).
    await act(async () => {
      root.render(d(LangProvider, null, d(MrFillsPanel, { runId: 7, closedIndexes: [0], onMutated: () => {} })));
    });
    await flush();

    await choose('Delete', 3); // bucket 0, closed
    expect(dialogText()).toContain(warning);
    await click(button('Cancel'));
    await choose('Delete', 1); // bucket 1, open
    expect(dialogText()).not.toContain('closed position');
    await click(button('Cancel'));
    await choose('Edit', 2); // bucket 0, closed
    expect(dialogText()).toContain(warning);
  });

  it('no fills: the empty note and no "Open all"', async () => {
    st.fills = [];
    await rerender({ refreshKey: 1 });
    expect(document.body.textContent).toContain('No fills.');
    expect(byId('mrDaysAll')).toBeNull();
    expect(byId('mrDaysMore')).toBeNull();
  });

  it('an edit keeps the opened days, the opened pieces and the days shown', async () => {
    const november = Array.from({ length: 12 }, (_, i) => fill(i + 1, `2026-11-${String(i + 1).padStart(2, '0')}`));
    // Two buys of bucket 2 on the newest day: one line of two pieces.
    const pieces = [13, 14].map((id) => fill(id, '2026-11-12', { bucketIdx: 1 }));
    st.fills = [...november, ...pieces];
    await rerender({ refreshKey: 1 });
    expect(days()).toHaveLength(10);
    await press('mrDaysMore');
    await press('mrDay-2026-11-01');
    await press('mrDay-2026-11-05');
    await press('mrDay-2026-11-05');
    await press('mrDay-2026-11-05');
    await press('fillLine-2026-11-12:1:buy');
    const before = openDates();
    expect(before).toContain('2026-11-01');

    await choose('Edit', 5);
    await act(async () => setInputValue(inputByTestId('manualSharesInput'), '99'));
    st.fills = st.fills.map((f) => ((f as { id: number }).id === 5 ? { ...(f as object), shares: 99 } : f));
    const reads = st.reads;
    await click(button('Save'));

    expect(st.reads).toBe(reads + 1);
    expect(mutated).toBe(1);
    expect(document.getElementById('fillMenu-5')!.closest('tr')!.textContent).toContain('99');
    expect(days()).toHaveLength(12);
    expect(openDates()).toEqual(before);
    expect(byId('fillLine-2026-11-12:1:buy')!.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('fillMenu-13')).not.toBeNull();
  });

  it('a change of refreshKey re-reads without folding anything, and keeps the table meanwhile', async () => {
    await press('mrDay-2026-11-11'); // folded again, the others stay open
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await gate;
      return stubbed(input, init);
    }) as typeof fetch;
    const table = container.querySelector('table');
    st.fills = [...FILLS, fill(4, '2026-11-13')];
    const reads = st.reads;

    await rerender({ refreshKey: 1 });
    expect(container.querySelector('table')).toBe(table);
    await act(async () => release());
    await flush();

    expect(st.reads).toBe(reads + 1);
    expect(dates()).toEqual(['2026-11-13', '2026-11-12', '2026-11-11', '2026-11-10']);
    expect(openDates()).toEqual(['2026-11-13', '2026-11-12', '2026-11-10']);
  });

  it('the same refreshKey again reads nothing', async () => {
    await rerender({ refreshKey: 1 });
    const reads = st.reads;
    await rerender({ refreshKey: 1 });
    expect(st.reads).toBe(reads);
  });

  it('a fill dated earlier than a lower id sits in its own day, and Delete follows id order', async () => {
    st.fills = [fill(81, '2026-12-22'), fill(83, '2026-12-21')];
    await rerender({ refreshKey: 1 });
    await openAllDays();
    expect(dates()).toEqual(['2026-12-22', '2026-12-21']);
    expect(document.getElementById('fillMenu-81')!.closest('tbody')!.textContent).toContain('2026-12-22');
    await menu(83);
    expect(document.getElementById('fillDelete-83')!.hasAttribute('aria-disabled')).toBe(false);
    await menu(81);
    expect(document.getElementById('fillDelete-81')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('deleting the only fill of a day removes the day and keeps the others open', async () => {
    await choose('Delete', 1);
    st.fills = FILLS.filter((f) => f.id !== 1);
    await click(button('Delete for real'));
    expect(dates()).toEqual(['2026-11-12', '2026-11-11']);
    expect(openDates()).toEqual(['2026-11-12', '2026-11-11']);
  });

  it('deleting one of two pieces leaves a plain row', async () => {
    const pieces = [fill(10, '2026-11-20'), fill(11, '2026-11-20')];
    st.fills = pieces;
    await rerender({ refreshKey: 1 });
    await press('fillLine-2026-11-20:0:buy');
    await choose('Delete', 11);
    st.fills = [pieces[0]!];
    await click(button('Delete for real'));
    expect(st.calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toEqual(['/api/mr/runs/7/fills/11']);
    expect(byId('fillLine-2026-11-20:0:buy')).toBeNull();
    expect(openDates()).toEqual(['2026-11-20']);
    expect(document.getElementById('fillMenu-10')).not.toBeNull();
    expect(document.getElementById('fillMenu-11')).toBeNull();
    expect(document.querySelectorAll('tbody td button')).toHaveLength(1);
  });

  it('a menu left open on a piece stays with its fill when an earlier piece goes', async () => {
    const pieces = [fill(10, '2026-11-20'), fill(11, '2026-11-20'), fill(12, '2026-11-20')];
    st.fills = pieces;
    await rerender({ refreshKey: 1 });
    await press('fillLine-2026-11-20:0:buy');
    await menu(11);
    st.fills = pieces.slice(1);
    await rerender({ refreshKey: 2 });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.getElementById('fillMenu-11')!.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('fillDelete-11')).not.toBeNull();
  });

  it('a menu left open closes when the list is read again without its fill', async () => {
    await menu(1);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    st.fills = FILLS.filter((f) => f.id !== 1);
    await rerender({ refreshKey: 1 });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.getElementById('fillDelete-1')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(st.calls).toEqual([]);
  });
});
