import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { PendingFillDto } from '../../api.types';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see PendingTable.test.tsx.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingTable } = await import('./PendingTable');
const { installFetchStub, restoreFetch } = await import('../../testing/fetchStub');
const { setInputValue } = await import('../../testing/dom');
const { PENDING_SELL } = await import('../../testing/pendingRow');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DATE_AFTER_TODAY = 'This date is after today (New York time). Change it before confirming.';
const DAY = '2026-11-13';

// Read before New York midnight (`today` the day before the row's date), then after it.
const BEFORE_MIDNIGHT: PendingFillDto = { ...PENDING_SELL, filledOn: DAY, today: '2026-11-12', detected: { ...PENDING_SELL.detected!, filledOn: DAY } };
const AFTER_MIDNIGHT: PendingFillDto = { ...BEFORE_MIDNIGHT, today: DAY };

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('PendingTable on regaining focus', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let listGets = 0;
  let listRow: PendingFillDto = BEFORE_MIDNIGHT;
  let now = 1_000_000;
  let clock: ReturnType<typeof spyOn>;

  beforeEach(async () => {
    listGets = 0;
    listRow = BEFORE_MIDNIGHT;
    now = 1_000_000;
    clock = spyOn(Date, 'now').mockImplementation(() => now);
    installFetchStub([
      {
        url: '/api/pending',
        get json() {
          listGets += 1;
          return [listRow];
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(PendingTable, { runId: 7 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    clock.mockRestore();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  const needsLines = () => Array.from(container.querySelectorAll('[data-needs-input] [data-needs-line]')).map((n) => n.textContent);
  const input = (label: string) => container.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  const bucket = () => container.querySelector('select[aria-label="Bucket"]') as HTMLSelectElement;

  async function focus() {
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
  }

  it('re-reads the list, so a row dated the new day is no longer marked after today', async () => {
    expect(needsLines()).toEqual([DATE_AFTER_TODAY]);
    expect(listGets).toBe(1);

    listRow = AFTER_MIDNIGHT;
    await focus();

    expect(listGets).toBe(2);
    expect(needsLines()).toEqual([]);
  });

  it('keeps a typed edit and a chosen bucket', async () => {
    await act(async () => setInputValue(input('Qty'), '11'));
    await act(async () => {
      bucket().value = '3';
      bucket().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(bucket().value).toBe('3');

    listRow = AFTER_MIDNIGHT;
    await focus();

    expect(listGets).toBe(2);
    expect(input('Qty').value).toBe('11');
    expect(bucket().value).toBe('3');
  });
});
