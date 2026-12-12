import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { FillDialog } = await import('./FillDialog');
const { setInputValue } = await import('../../testing/dom');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

describe('FillDialog when the chosen bucket changed', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  beforeEach(() => {
    calls = installFetchStub([{ method: 'POST', url: '', status: 409, json: { error: 'bucket-changed' } }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('words the refusal, asks the host to re-read the run, keeps the dialog open and resets the choice', async () => {
    let stale = 0;
    let saved = 0;
    let closed = 0;
    await act(async () => {
      root.render(
        d(FillDialog, {
          runId: 7,
          initialSide: 'buy',
          mergeableBuckets: [],
          emptyBuckets: [2],
          onClose: () => void (closed += 1),
          onSaved: () => void (saved += 1),
          onStale: () => void (stale += 1),
        }),
      );
    });
    const select = byId('manualBucketSelect') as HTMLSelectElement;
    await act(async () => {
      select.value = '2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      setInputValue(byId('manualSharesInput') as HTMLInputElement, '5');
      setInputValue(byId('manualPriceInput') as HTMLInputElement, '12.5');
    });
    const add = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Add fill')!;
    await act(async () => add.click());
    await act(async () => {
      await Promise.resolve();
    });

    expect(calls[0]!.body).toMatchObject({ bucketIdx: 2, bucketIntent: 'start' });
    expect(byId('error')?.textContent).toBe('Bucket 3 changed since this page was read. Pick the bucket again.');
    expect(stale).toBe(1);
    expect(saved).toBe(0);
    expect(closed).toBe(0);
    expect((byId('manualBucketSelect') as HTMLSelectElement).value).toBe('');
  });
});
