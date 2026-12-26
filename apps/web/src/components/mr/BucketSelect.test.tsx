import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { HeldBucketDto } from '../../api.types';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrBucketSelect } = await import('./BucketSelect');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('MrBucketSelect', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  async function render(value: string, held: HeldBucketDto[] = [{ index: 0, shares: 10 }], side: 'buy' | 'sell' = 'sell') {
    await act(async () => {
      root.render(d(MrBucketSelect, { value, held, side, onChange: () => {}, 'aria-label': 'Bucket' }));
    });
    return container.querySelector('select')!;
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('labels buckets 1-based, like the bucket board, and keeps a chosen bucket that is no longer held visible', async () => {
    const select = await render('3');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 4']);
    expect(select.value).toBe('3');
  });

  it('labels a buy picker Add to bucket N, keeping Automatic and 0-based values', async () => {
    const select = await render('', [{ index: 5, shares: 26 }], 'buy');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Automatic', 'Add to bucket 6 · 26 sh']);
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', '5']);
  });

  it('keeps the option values on the stored 0-based index', async () => {
    const select = await render('3');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', '0', '3']);
  });

  it('adds no extra option for a held choice or for Automatic', async () => {
    expect((await render('0')).options.length).toBe(2);
    expect((await render('')).options.length).toBe(2);
  });

  const DETAILED: HeldBucketDto[] = [
    { index: 0, shares: 10, buyPrice: '965000', boughtOn: '2026-11-02', target: '985000', stop: '900000', matchesOrder: false },
    { index: 2, shares: 7, buyPrice: '880000', boughtOn: '2026-11-04', target: null, stop: '850000', matchesOrder: true },
  ];
  const texts = async (held: HeldBucketDto[], side: 'buy' | 'sell', value = '') =>
    Array.from((await render(value, held, side)).options).map((o) => o.textContent);

  it('a sell option adds the buy price and date, the target and the stop, and marks the matching bucket', async () => {
    expect(await texts(DETAILED, 'sell')).toEqual([
      'Automatic',
      'Bucket 1 · 10 sh · Bought $96.50 on 2026-11-02 · Target $98.50 · Stop $90.00',
      'Bucket 3 · 7 sh · Bought $88.00 on 2026-11-04 · Stop $85.00 · matches the order',
    ]);
  });

  it('a buy option adds the buy price and date only', async () => {
    expect(await texts(DETAILED, 'buy')).toEqual([
      'Automatic',
      'Add to bucket 1 · 10 sh · Bought $96.50 on 2026-11-02',
      'Add to bucket 3 · 7 sh · Bought $88.00 on 2026-11-04',
    ]);
  });

  it('a bucket without a buy date shows the price alone, and one with neither shows what it has', async () => {
    const held: HeldBucketDto[] = [
      { index: 0, shares: 10, buyPrice: '965000', boughtOn: null },
      { index: 1, shares: 10, buyPrice: null, target: '985000' },
    ];
    expect(await texts(held, 'sell')).toEqual(['Automatic', 'Bucket 1 · 10 sh · Buy $96.50', 'Bucket 2 · 10 sh · Target $98.50']);
  });

  it('a choice that is no longer held stays listed by its number only', async () => {
    expect((await texts(DETAILED, 'sell', '5')).slice(-1)).toEqual(['Bucket 6']);
  });
});
