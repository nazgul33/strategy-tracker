import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { restoreFetch } from '../../testing/fetchStub';

GlobalRegistrator.register();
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

  it('dialog delete with a nonzero delta also gates onMutated behind the OK', async () => {
    st.delDelta = -120;
    await click(document.getElementById('fillEdit-3')!);
    await click(document.querySelector('[data-testid="fillDeleteBtn"]')!);
    await click(button('Delete for real'));
    // MrFillDialog's own success step holds onSaved, so onMutated waits for OK.
    expect(document.body.textContent ?? '').toContain('-$1.20');
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).not.toBeNull();
    expect(mutated).toBe(0);
    await click(button('OK'));
    expect(mutated).toBe(1);
  });

  it('row delete result modal: the X button dismisses and fires onMutated too', async () => {
    st.delDelta = 80;
    await click(document.getElementById('fillDelete-1')!);
    await click(button('Delete for real'));
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).not.toBeNull();
    expect(mutated).toBe(0);
    await click(document.querySelector('[role="dialog"] button[aria-label="Cancel"]')!);
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).toBeNull();
    expect(mutated).toBe(1);
  });

  it('dialog delete result modal: backdrop dismiss fires onMutated too', async () => {
    st.delDelta = -120;
    await click(document.getElementById('fillEdit-3')!);
    await click(document.querySelector('[data-testid="fillDeleteBtn"]')!);
    await click(button('Delete for real'));
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).not.toBeNull();
    expect(mutated).toBe(0);
    await click(document.querySelector('[role="dialog"]')!);
    expect(document.querySelector('[data-testid="recalc-result-modal"]')).toBeNull();
    expect(mutated).toBe(1);
  });

  // Re-render the shared root with closed bucket 0 (fills 2 and 3 live there).
  async function mountClosedBucketPanel() {
    await act(async () => {
      root.render(d(LangProvider, null, d(MrFillsPanel, { runId: 7, closedIndexes: [0], onMutated: () => {} })));
    });
    await flush();
  }

  it('row delete confirm warns when the bucket is closed', async () => {
    await mountClosedBucketPanel();
    await click(document.getElementById('fillDelete-3')!); // bucket 0, closed
    expect(document.querySelector('[role="dialog"]')!.textContent ?? '').toContain(
      'This fill belongs to a closed position. Saving re-derives all later history and may book a cash adjustment.',
    );
  });

  it('row delete confirm does not warn for an open bucket', async () => {
    await mountClosedBucketPanel();
    await click(document.getElementById('fillDelete-1')!); // bucket 1, open
    expect(document.querySelector('[role="dialog"]')!.textContent ?? '').not.toContain('closed position');
  });

  it('edit dialog warns when the fill is in a closed bucket', async () => {
    await mountClosedBucketPanel();
    await click(document.getElementById('fillEdit-2')!); // bucket 0, closed
    expect(document.querySelector('[role="dialog"]')!.textContent ?? '').toContain(
      'This fill belongs to a closed position. Saving re-derives all later history and may book a cash adjustment.',
    );
  });
});

