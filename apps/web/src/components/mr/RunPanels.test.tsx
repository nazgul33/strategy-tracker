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
  it('renders the fills table from the stubbed GET with an Edit button per row', () => {
    expect(document.getElementById('fillEdit-2')).not.toBeNull();
    expect(document.getElementById('fillEdit-3')).not.toBeNull();
    expect(document.body.textContent ?? '').not.toContain('No fills.');
    // One row-level Delete per bucket: that bucket's newest fill (ids 1 and 3).
    expect(document.getElementById('fillDelete-1')).not.toBeNull();
    expect(document.getElementById('fillDelete-3')).not.toBeNull();
    expect(document.getElementById('fillDelete-2')).toBeNull();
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

  it("shows Delete in the dialog for each bucket's last fill", async () => {
    await click(document.getElementById('fillEdit-3')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="fillDeleteBtn"]')).not.toBeNull();
    await click(button('Cancel'));

    await click(document.getElementById('fillEdit-1')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="fillDeleteBtn"]')).not.toBeNull();
    await click(button('Cancel'));

    // id 2 shares bucket 0 with the newer id 3, so the server would reject it.
    await click(document.getElementById('fillEdit-2')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="fillDeleteBtn"]')).toBeNull();
  });

  it('deletes from the row: confirm modal, DELETE recorded, onMutated fired', async () => {
    await click(document.getElementById('fillDelete-1')!);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent ?? '').toContain('(4 shares)');

    await click(button('Delete for real'));

    const del = st.calls.filter((c) => c.method === 'DELETE');
    expect(del.length).toBe(1);
    expect(del[0]!.url).toContain('/api/mr/runs/7/fills/1');
    expect(mutated).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('row delete cancel: no DELETE call, dialog closed', async () => {
    await click(document.getElementById('fillDelete-1')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await click(button('Cancel'));

    expect(st.calls.filter((c) => c.method === 'DELETE').length).toBe(0);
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

  it('row delete refused as run-closed: the dialog words the refusal', async () => {
    st.failDelete = true;
    st.failCode = 'run-closed';
    await click(document.getElementById('fillDelete-1')!);
    await click(button('Delete for real'));

    expect(document.querySelector('[role="dialog"]')!.textContent ?? '').toContain(
      'This run is closed: its books can no longer be changed.',
    );
    expect(mutated).toBe(0);
  });

  it('deletes the last fill through the confirm step: DELETE recorded, onMutated fired', async () => {
    await click(document.getElementById('fillEdit-3')!);
    await click(document.querySelector('[data-testid="fillDeleteBtn"]')!);
    expect(button('Delete for real')).toBeDefined();
    await click(button('Delete for real'));

    const del = st.calls.filter((c) => c.method === 'DELETE');
    expect(del.length).toBe(1);
    expect(del[0]!.url).toContain('/api/mr/runs/7/fills/3');
    expect(mutated).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

});
