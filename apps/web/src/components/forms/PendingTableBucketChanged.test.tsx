import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { PendingFillDto } from '../../api.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { PENDING_ROW as ROW } from '../../testing/pendingRow';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see PendingTable.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingTable } = await import('./PendingTable');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BUY: PendingFillDto = {
  ...ROW,
  id: 9,
  runId: 7,
  side: 'buy',
  mergeableBuckets: [{ index: 5, shares: 26 }],
  emptyBuckets: [2, 3],
};

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('PendingTable when the chosen bucket changed', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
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

  it('words the 409 bucket-changed refusal, re-reads the list and leaves the row unconfirmed on Automatic', async () => {
    let list: PendingFillDto[] = [BUY];
    let reads = 0;
    const calls = installFetchStub([
      { method: 'POST', url: '/api/pending', status: 409, json: { error: 'bucket-changed' } },
      {
        url: '/api/pending',
        get json() {
          reads += 1;
          return list;
        },
      },
    ]);
    await act(async () => {
      root.render(d(PendingTable, {}));
    });
    await flush();
    const select = () => container.querySelector('select[aria-label="Bucket"]') as HTMLSelectElement;
    await act(async () => {
      select().value = '3';
      select().dispatchEvent(new Event('change', { bubbles: true }));
    });
    // Another fill has taken bucket 4 by the time the confirm lands.
    list = [{ ...BUY, emptyBuckets: [2], mergeableBuckets: [{ index: 3, shares: 4 }, { index: 5, shares: 26 }] }];
    const readsBefore = reads;
    const confirm = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Confirm')!;
    await act(async () => confirm.click());
    await flush();

    expect(calls[0]!.body).toEqual({ overrides: { bucketIdx: 3, bucketIntent: 'start' } });
    expect(container.querySelector('[data-testid="pendingActionError"]')?.textContent).toBe(
      'Bucket 4 changed since this page was read. Pick the bucket again.',
    );
    expect(reads).toBeGreaterThan(readsBefore);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(select().value).toBe('');
    expect(Array.from(select().options).map((o) => o.textContent)).toEqual([
      'Automatic',
      'Add to bucket 4 · 4 sh',
      'Add to bucket 6 · 26 sh',
      'Start bucket 3',
    ]);
  });
});
