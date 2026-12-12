import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { PendingFillDto } from '../../api.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { setInputValue } from '../../testing/dom';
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

const SELL_NINE: PendingFillDto = {
  ...ROW,
  id: 9,
  runId: 7,
  side: 'sell',
  detected: { ...ROW.detected!, side: 'sell' },
  heldBuckets: [
    { index: 0, shares: 10 },
    { index: 3, shares: 4 },
  ],
};
const SELL_TEN: PendingFillDto = {
  ...ROW,
  id: 10,
  runId: 8,
  side: 'sell',
  detected: { ...ROW.detected!, side: 'sell' },
  heldBuckets: [{ index: 1, shares: 5 }],
};

const BUY_NINE: PendingFillDto = {
  ...ROW,
  id: 9,
  runId: 7,
  side: 'buy',
  heldBuckets: [
    { index: 1, shares: 10 },
    { index: 5, shares: 26 },
  ],
  mergeableBuckets: [{ index: 5, shares: 26 }],
};

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function choose(el: Element | null, value: string) {
  if (!(el instanceof HTMLSelectElement)) throw new Error('not a select');
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('PendingTable bucket selector', () => {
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

  async function renderRows(rows: PendingFillDto[]): Promise<FetchCalls> {
    const calls = installFetchStub([
      { method: 'POST', url: '/api/pending', json: { ok: true } },
      { url: '/api/pending', json: rows },
    ]);
    await act(async () => {
      root.render(d(PendingTable, {}));
    });
    await flush();
    return calls;
  }

  const rowOf = (id: number) => {
    const tr = Array.from(container.querySelectorAll('tbody tr'))[id === 9 ? 0 : 1];
    if (!tr) throw new Error(`row ${id} not found`);
    return tr;
  };
  const bucketSelect = (id: number) => rowOf(id).querySelector('select[aria-label="Bucket"]');
  const optionTexts = (el: Element | null) => Array.from((el as HTMLSelectElement).options).map((o) => o.textContent);
  const sideSelect = (id: number) => rowOf(id).querySelector('select[aria-label="Side"]');
  const promptOpen = () => container.querySelector('[role=dialog]') !== null;

  async function pressButton(text: string) {
    const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text);
    if (!btn) throw new Error(`button ${text} not found`);
    await act(async () => (btn as HTMLButtonElement).click());
    await flush();
  }

  async function confirmRow(id: number) {
    const btn = Array.from(rowOf(id).querySelectorAll('button')).find((b) => b.textContent === 'Confirm');
    if (!btn) throw new Error('confirm button not found');
    await act(async () => (btn as HTMLButtonElement).click());
    await flush();
  }

  it("each sell row offers its own run's held buckets", async () => {
    await renderRows([SELL_NINE, SELL_TEN]);
    expect(optionTexts(bucketSelect(9))).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 4 · 4 sh']);
    expect(optionTexts(bucketSelect(10))).toEqual(['Automatic', 'Bucket 2 · 5 sh']);
  });

  it("a sell row's options say what identifies each bucket and mark the one the order matches", async () => {
    await renderRows([
      {
        ...SELL_NINE,
        heldBuckets: [
          { index: 0, shares: 10, buyPrice: '1000000', boughtOn: '2026-11-02', target: '1030000', stop: '970000', matchesOrder: false },
          { index: 3, shares: 4, buyPrice: '880000', boughtOn: '2026-11-04', target: '910000', stop: '854000', matchesOrder: true },
        ],
      },
    ]);
    expect(optionTexts(bucketSelect(9))).toEqual([
      'Automatic',
      'Bucket 1 · 10 sh · Bought $100.00 on 2026-11-02 · Target $103.00 · Stop $97.00',
      'Bucket 4 · 4 sh · Bought $88.00 on 2026-11-04 · Target $91.00 · Stop $85.40 · matches the order',
    ]);
  });

  it("a buy row's options say when and at what price each bucket was bought", async () => {
    await renderRows([
      { ...BUY_NINE, mergeableBuckets: [{ index: 5, shares: 26, buyPrice: '880000', boughtOn: '2026-11-04', target: null, stop: null, matchesOrder: false }] },
    ]);
    expect(optionTexts(bucketSelect(9))).toEqual(['Automatic', 'Add to bucket 6 · 26 sh · Bought $88.00 on 2026-11-04']);
  });

  it("a buy row's options also offer to start each empty bucket, after the held ones", async () => {
    await renderRows([{ ...BUY_NINE, emptyBuckets: [2, 3] }]);
    expect(optionTexts(bucketSelect(9))).toEqual(['Automatic', 'Add to bucket 6 · 26 sh', 'Start bucket 3', 'Start bucket 4']);
  });

  it('a sell row offers no empty bucket to start', async () => {
    await renderRows([{ ...SELL_NINE, emptyBuckets: [2, 3] }]);
    expect(optionTexts(bucketSelect(9)).some((o) => o?.startsWith('Start'))).toBe(false);
  });

  it('a chosen empty bucket is posted as bucketIdx', async () => {
    const calls = await renderRows([{ ...BUY_NINE, emptyBuckets: [2, 3] }]);
    await choose(bucketSelect(9), '3');
    await confirmRow(9);
    expect((calls[0]!.body as { overrides: { bucketIdx?: number } }).overrides.bucketIdx).toBe(3);
  });

  it('a "Start bucket N" choice posts bucketIntent start, an "Add to bucket N" choice posts add, Automatic posts none', async () => {
    const calls = await renderRows([{ ...BUY_NINE, emptyBuckets: [2, 3] }]);
    await choose(bucketSelect(9), '3');
    await confirmRow(9);
    expect(calls[0]!.body).toEqual({ overrides: { bucketIdx: 3, bucketIntent: 'start' } });
    await choose(bucketSelect(9), '5');
    await confirmRow(9);
    expect(calls[1]!.body).toEqual({ overrides: { bucketIdx: 5, bucketIntent: 'add' } });
    await choose(bucketSelect(9), '');
    await confirmRow(9);
    expect(calls[2]!.body).toEqual({});
  });

  it('a "Start bucket N" choice the server has since filled stays selected as a plain "Bucket N" option, and the confirm still posts that index with the start intent it was picked as', async () => {
    let list: PendingFillDto[] = [{ ...BUY_NINE, emptyBuckets: [2, 3] }];
    let now = 1_000_000;
    const clock = spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const calls = installFetchStub([
        { method: 'POST', url: '/api/pending', json: { ok: true } },
        { url: '/api/pending', get json() { return list; } },
      ]);
      await act(async () => {
        root.render(d(PendingTable, {}));
      });
      await flush();
      await choose(bucketSelect(9), '3');
      expect((bucketSelect(9) as HTMLSelectElement).value).toBe('3');

      // Bucket 4 (index 3) is held by now and cannot take more: it is in neither list.
      list = [{ ...BUY_NINE, emptyBuckets: [2] }];
      now += 60_000;
      await act(async () => void window.dispatchEvent(new Event('focus')));
      await flush();

      expect(optionTexts(bucketSelect(9))).toEqual(['Automatic', 'Add to bucket 6 · 26 sh', 'Start bucket 3', 'Bucket 4']);
      expect((bucketSelect(9) as HTMLSelectElement).value).toBe('3');
      await confirmRow(9);
      expect(calls.filter((c) => c.method === 'POST')[0]!.body).toEqual({ overrides: { bucketIdx: 3, bucketIntent: 'start' } });
    } finally {
      clock.mockRestore();
    }
  });

  it('the header has a Bucket column and as many headers as cells', async () => {
    await renderRows([SELL_NINE]);
    const headers = Array.from(container.querySelectorAll('thead th'));
    expect(headers.length).toBe(10);
    expect(headers[6]!.textContent).toBe('Bucket');
    expect(container.querySelectorAll('tbody tr td').length).toBe(10);
  });

  it('an untouched confirm posts no overrides', async () => {
    const calls = await renderRows([SELL_NINE, SELL_TEN]);
    await confirmRow(9);
    expect(calls.length).toBe(1);
    expect(calls[0]!.body).toEqual({});
  });

  it('a chosen bucket is posted as an override without opening the screenshot prompt', async () => {
    const calls = await renderRows([SELL_NINE, SELL_TEN]);
    await choose(bucketSelect(9), '3');
    await confirmRow(9);
    expect(promptOpen()).toBe(false);
    expect(calls.length).toBe(1);
    expect(calls[0]!.body).toEqual({ overrides: { bucketIdx: 3 } });
  });

  it("one row's bucket choice does not leak into another row", async () => {
    const calls = await renderRows([SELL_NINE, SELL_TEN]);
    await choose(bucketSelect(9), '3');
    await confirmRow(10);
    expect(calls[0]!.body).toEqual({});
  });

  it('a bucket chosen on a buy row posts it as bucketIdx', async () => {
    const calls = await renderRows([BUY_NINE]);
    await choose(bucketSelect(9), '5');
    await confirmRow(9);
    expect(calls.length).toBe(1);
    expect(calls[0]!.body).toEqual({ overrides: { bucketIdx: 5, bucketIntent: 'add' } });
  });

  it('a bucket chosen on a sell row is dropped when the side is switched to buy', async () => {
    const calls = await renderRows([{ ...SELL_NINE, mergeableBuckets: [{ index: 3, shares: 4 }] }]);
    await choose(bucketSelect(9), '3');
    await choose(sideSelect(9), 'buy');
    await confirmRow(9);
    await pressButton('Keep for review');
    expect((calls[0]!.body as { overrides: unknown }).overrides).toEqual({ side: 'buy' });
  });

  it('a bucket chosen on a buy row is dropped when the side is switched to sell', async () => {
    const calls = await renderRows([BUY_NINE]);
    await choose(bucketSelect(9), '5');
    await choose(sideSelect(9), 'sell');
    await confirmRow(9);
    await pressButton('Keep for review');
    expect((calls[0]!.body as { overrides: unknown }).overrides).toEqual({ side: 'sell' });
  });

  it('a chosen bucket survives the default-fee popup and the keep prompt', async () => {
    const calls = await renderRows([SELL_NINE]);
    await choose(bucketSelect(9), '3');
    await act(async () => setInputValue(rowOf(9).querySelector('input[aria-label="Fee"]') as HTMLInputElement, ''));
    await confirmRow(9);
    await pressButton('Use auto fee');
    await pressButton('Keep for review');
    expect(calls.length).toBe(1);
    expect((calls[0]!.body as { overrides: { bucketIdx?: number } }).overrides.bucketIdx).toBe(3);
  });

  it('a buy row offers Automatic and Add to bucket N for each mergeable bucket only', async () => {
    await renderRows([BUY_NINE]);
    expect(optionTexts(bucketSelect(9))).toEqual(['Automatic', 'Add to bucket 6 · 26 sh']);
  });

  it('a row whose side vision missed shows no bucket selector', async () => {
    await renderRows([{ ...SELL_NINE, detected: { ...SELL_NINE.detected!, side: null } }]);
    expect(bucketSelect(9)).toBeNull();
  });
});
