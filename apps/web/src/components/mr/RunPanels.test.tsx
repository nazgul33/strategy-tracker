import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { restoreFetch } from '../../testing/fetchStub';

GlobalRegistrator.register();
import { inputByTestId, setInputValue } from '../../testing/dom';
import { fillsStubKit } from '../../testing/mrFillsStub';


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
const { st, stubFetch, flush, button, click } = fillsStubKit(act);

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
  });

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
  it("renders the fills table with an Edit per row, and Delete on the row and in the dialog for each bucket's last fill", async () => {
    expect(document.getElementById('fillEdit-2')).not.toBeNull();
    expect(document.getElementById('fillEdit-3')).not.toBeNull();
    expect(document.body.textContent ?? '').not.toContain('No fills.');
    // One row-level Delete per bucket: that bucket's newest fill (ids 1 and 3).
    expect(document.getElementById('fillDelete-1')).not.toBeNull();
    expect(document.getElementById('fillDelete-3')).not.toBeNull();
    expect(document.getElementById('fillDelete-2')).toBeNull();

    for (const id of [3, 1]) {
      await click(document.getElementById(`fillEdit-${id}`)!);
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="fillDeleteBtn"]')).not.toBeNull();
      await click(button('Cancel'));
    }
    // id 2 shares bucket 0 with the newer id 3, so the server would reject it.
    await click(document.getElementById('fillEdit-2')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="fillDeleteBtn"]')).toBeNull();
  });

  it('edits the buy row: prefilled, PUTs the payload, fires onMutated once, unmounts', async () => {
    await click(document.getElementById('fillEdit-2')!);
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
    await click(document.getElementById('fillDelete-1')!);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent ?? '').toContain('(4 shares)');
    await click(button('Cancel'));
    expect(st.calls.filter((c) => c.method === 'DELETE').length).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click(document.getElementById('fillDelete-1')!);
    await click(button('Delete for real'));

    const del = st.calls.filter((c) => c.method === 'DELETE');
    expect(del.length).toBe(1);
    expect(del[0]!.url).toContain('/api/mr/runs/7/fills/1');
    expect(mutated).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('row delete rejected by the server: dialog stays open with the error, onMutated not fired', async () => {
    st.failDelete = true;
    await click(document.getElementById('fillDelete-1')!);
    await click(button('Delete for real'));

    expect(st.calls.filter((c) => c.method === 'DELETE').length).toBe(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent ?? '').toContain('Only the last fill of a bucket can be deleted.');
    expect(mutated).toBe(0);
  });

  it('row delete with a nonzero delta: result modal first, OK dismisses and fires onMutated', async () => {
    st.delDelta = 80;
    await click(document.getElementById('fillDelete-1')!);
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

    await click(document.getElementById('fillDelete-3')!); // bucket 0, closed
    expect(dialogText()).toContain(warning);
    await click(button('Cancel'));
    await click(document.getElementById('fillDelete-1')!); // bucket 1, open
    expect(dialogText()).not.toContain('closed position');
    await click(button('Cancel'));
    await click(document.getElementById('fillEdit-2')!); // bucket 0, closed
    expect(dialogText()).toContain(warning);
  });
});
