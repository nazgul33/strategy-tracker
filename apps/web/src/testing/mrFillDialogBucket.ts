// The MrFillDialog bucket-selector suites' shared harness: the DOM helpers, the POST stub and the render function.
// React and MrFillDialog load inside the function because they have to load after GlobalRegistrator.register();
// call hooks() inside the suite's describe.
import { afterEach, beforeEach, expect } from 'bun:test';
import { installFetchStub, restoreFetch } from './fetchStub';
import type { FetchCalls } from './fetchStub';

const HELD = [
  { index: 0, shares: 10 },
  { index: 2, shares: 7 },
];

export async function fillDialogBucketHarness() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { MrFillDialog } = await import('../components/mr/FillDialog');
  const d = React.createElement;

  const h = {
    stub: undefined as unknown as FetchCalls,
    postFailure: null as { status: number; error: string } | null,
    container: undefined as unknown as HTMLDivElement,
    root: undefined as unknown as ReturnType<typeof createRoot>,
    element(id: string): Element | null {
      return document.querySelector(`[data-testid="${id}"]`);
    },
    bucketSelect(): HTMLSelectElement {
      const el = h.element('manualBucketSelect');
      if (!(el instanceof HTMLSelectElement)) throw new Error('bucket select not found');
      return el;
    },
    optionTexts(select: HTMLSelectElement): string[] {
      return Array.from(select.options).map((o) => o.textContent ?? '');
    },
    async choose(el: Element | null, value: string) {
      if (!(el instanceof HTMLSelectElement)) throw new Error('not a select');
      await act(async () => {
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    },
    async type(id: string, value: string) {
      const el = h.element(id);
      if (!(el instanceof HTMLInputElement)) throw new Error(`[${id}] is not an input`);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    },
    async fillAndAdd() {
      await h.type('manualSharesInput', '5');
      await h.type('manualPriceInput', '12.5');
      const add = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Add fill');
      if (!add) throw new Error('Add button not found');
      await act(async () => {
        add.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
    },
    postedBody(): Record<string, unknown> {
      expect(h.stub.length).toBe(1);
      return h.stub[0]!.body as Record<string, unknown>;
    },
    async render(props: Record<string, unknown> = {}) {
      await act(async () => {
        h.root.render(d(MrFillDialog, { runId: 7, heldBuckets: HELD, onClose: () => {}, onSaved: () => {}, ...props }));
      });
    },
    hooks() {
      beforeEach(() => {
        h.postFailure = null;
        h.stub = installFetchStub([
          {
            method: 'POST',
            url: '',
            get status() {
              return h.postFailure ? h.postFailure.status : 200;
            },
            get json() {
              return h.postFailure ? { error: h.postFailure.error } : { ok: true };
            },
          },
        ]);
        h.container = document.createElement('div');
        document.body.appendChild(h.container);
        h.root = createRoot(h.container);
      });

      afterEach(() => {
        act(() => h.root.unmount());
        h.container.remove();
        restoreFetch();
      });
    },
  };
  return h;
}
