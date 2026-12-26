import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillDialog } = await import('./FillDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Bucket 1 (index 0) is held and can take more, bucket 2 (index 1) is force-sell, buckets 3 and 4 (index 2, 3) are empty.
const HELD = [
  { index: 0, shares: 10 },
  { index: 1, shares: 6 },
];
const MERGEABLE = [{ index: 0, shares: 10 }];
const EMPTY = [2, 3];

let stub: FetchCalls;

function element(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

function bucketSelect(): HTMLSelectElement {
  const el = element('manualBucketSelect');
  if (!(el instanceof HTMLSelectElement)) throw new Error('bucket select not found');
  return el;
}

function optionTexts(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((o) => o.textContent ?? '');
}

async function choose(el: Element | null, value: string) {
  if (!(el instanceof HTMLSelectElement)) throw new Error('not a select');
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function type(id: string, value: string) {
  const el = element(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`[${id}] is not an input`);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function fillAndAdd() {
  await type('manualSharesInput', '5');
  await type('manualPriceInput', '12.5');
  const add = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Add fill');
  if (!add) throw new Error('Add button not found');
  await act(async () => {
    add.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function postedBody(): Record<string, unknown> {
  expect(stub.length).toBe(1);
  return stub[0]!.body as Record<string, unknown>;
}

describe('MrFillDialog bucket select for a buy', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  async function render(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(
        d(MrFillDialog, {
          runId: 7,
          initialSide: 'buy',
          heldBuckets: HELD,
          mergeableBuckets: MERGEABLE,
          emptyBuckets: EMPTY,
          onClose: () => {},
          onSaved: () => {},
          ...props,
        }),
      );
    });
  }

  beforeEach(() => {
    stub = installFetchStub([{ method: 'POST', url: '', status: 200, json: { ok: true } }]);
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

  it('shows the select for a buy, on Automatic', async () => {
    await render();
    expect(bucketSelect().value).toBe('');
  });

  it('lists Automatic, the buckets that can take more, then the empty ones, and no force-sell bucket', async () => {
    await render();
    expect(optionTexts(bucketSelect())).toEqual([
      'Automatic',
      'Add to bucket 1 · 10 sh',
      'Start bucket 3',
      'Start bucket 4',
    ]);
  });

  it('with no empty bucket offers only Automatic and the held buckets', async () => {
    await render({ emptyBuckets: [] });
    expect(optionTexts(bucketSelect())).toEqual(['Automatic', 'Add to bucket 1 · 10 sh']);
  });

  it('Automatic posts no bucketIdx', async () => {
    await render();
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('buy');
    expect('bucketIdx' in body).toBe(false);
    expect('bucketIntent' in body).toBe(false);
  });

  it('start bucket 3 posts bucketIdx 2', async () => {
    await render();
    await choose(bucketSelect(), '2');
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('buy');
    expect(body.bucketIdx).toBe(2);
    expect(body.bucketIntent).toBe('start');
  });

  it('add to bucket 1 posts bucketIdx 0', async () => {
    await render();
    await choose(bucketSelect(), '0');
    await fillAndAdd();
    expect(postedBody().bucketIdx).toBe(0);
    expect(postedBody().bucketIntent).toBe('add');
  });

  it('the sell options are unchanged and a buy choice does not leak into a sell', async () => {
    await render();
    await choose(bucketSelect(), '2');
    await choose(element('manualSideSelect'), 'sell');
    expect(optionTexts(bucketSelect())).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 2 · 6 sh']);
    expect(bucketSelect().value).toBe('');
    await fillAndAdd();
    expect('bucketIdx' in postedBody()).toBe(false);
  });

  it('edit mode has no select', async () => {
    await render({
      fill: {
        id: 3,
        runId: 7,
        bucketIdx: 1,
        side: 'buy',
        ticker: 'AAPL',
        shares: 10,
        price: '3402300',
        fee: 102,
        filledOn: '2026-11-06',
        source: 'manual',
        createdAt: '2026-11-06 10:00:00',
      },
    });
    expect(element('manualBucketSelect')).toBeNull();
  });
});
