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

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const HELD = [
  { index: 0, shares: 10 },
  { index: 2, shares: 7 },
];

let stub: FetchCalls;
let postFailure: { status: number; error: string } | null = null;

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

describe('FillDialog bucket selector', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  async function render(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(d(FillDialog, { runId: 7, heldBuckets: HELD, onClose: () => {}, onSaved: () => {}, ...props }));
    });
  }

  beforeEach(() => {
    postFailure = null;
    stub = installFetchStub([
      {
        method: 'POST',
        url: '',
        get status() {
          return postFailure ? postFailure.status : 200;
        },
        get json() {
          return postFailure ? { error: postFailure.error } : { ok: true };
        },
      },
    ]);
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

  it('a buy with no buckets to offer lists only Automatic', async () => {
    await render();
    expect(optionTexts(bucketSelect())).toEqual(['Automatic']);
  });

  it("a sell offers Automatic and the run's held buckets", async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    expect(optionTexts(bucketSelect())).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 3 · 7 sh']);
    expect(bucketSelect().value).toBe('');
  });

  it('Automatic posts no bucketIdx', async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('sell');
    expect('bucketIdx' in body).toBe(false);
  });

  it('a chosen bucket is posted as bucketIdx', async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '2');
    await fillAndAdd();
    expect(postedBody().bucketIdx).toBe(2);
  });

  it('a bucket chosen and then the side switched to buy posts no bucketIdx', async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '2');
    await choose(element('manualSideSelect'), 'buy');
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('buy');
    expect('bucketIdx' in body).toBe(false);
  });

  it('a bucket chosen, the side switched to buy and back to sell is still chosen', async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '2');
    await choose(element('manualSideSelect'), 'buy');
    await choose(element('manualSideSelect'), 'sell');
    expect(bucketSelect().value).toBe('2');
  });

  it('edit mode has no bucket selector', async () => {
    await render({
      fill: {
        id: 3,
        runId: 7,
        bucketIdx: 1,
        side: 'sell',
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

  it('reads a bucket-not-held answer localized', async () => {
    postFailure = { status: 422, error: 'bucket-not-held' };
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '0');
    await fillAndAdd();
    expect(element('error')?.textContent).toBe('This bucket is not currently held.');
  });

  describe("the fill day's target and stop", () => {
    const DETAILED = [
      { index: 0, shares: 10, buyPrice: '965000', boughtOn: '2026-11-02' },
      { index: 2, shares: 7, buyPrice: '880000', boughtOn: '2026-11-04' },
    ];
    const ORDERS = [
      { id: 1, runId: 7, tradeDate: '2026-11-06', kind: 'sell_loc', bucketIdx: 0, limitPrice: '985000', shares: 10, status: 'open', skipReason: null, cancelReason: null },
      { id: 2, runId: 7, tradeDate: '2026-11-06', kind: 'stop_sell', bucketIdx: 0, limitPrice: '900000', shares: 10, status: 'open', skipReason: null, cancelReason: null },
    ];
    let orderUrls: string[] = [];
    let ordersStatus = 200;
    // Dates whose answer waits until `release(date, orders)`: lets a test deliver answers out of order.
    let held = new Map<string, (orders: unknown[]) => void>();
    let holdDates: string[] = [];
    const release = async (date: string, orders: unknown[]) => {
      await act(async () => {
        held.get(date)!(orders);
        await Promise.resolve();
      });
    };

    beforeEach(() => {
      orderUrls = [];
      ordersStatus = 200;
      held = new Map();
      holdDates = [];
      const stubbed = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/orders') && (init?.method ?? 'GET') === 'GET') {
          orderUrls.push(String(input));
          const date = holdDates.find((d) => String(input).includes(`date=${d}`));
          if (date !== undefined) {
            return new Promise<Response>((resolve) => {
              held.set(date, (orders) => resolve(new Response(JSON.stringify(orders), { status: 200 })));
            });
          }
          return new Response(JSON.stringify(ordersStatus === 200 ? ORDERS : {}), { status: ordersStatus });
        }
        return stubbed(input, init);
      }) as typeof fetch;
    });

    async function sellOnTheSixth() {
      await render({ heldBuckets: DETAILED });
      await choose(element('manualSideSelect'), 'sell');
      await type('manualDateInput', '2026-11-06');
      await act(async () => {
        await Promise.resolve();
      });
    }

    it("a sell's options add the target and stop of the fill's date, with no order-match tag", async () => {
      await sellOnTheSixth();
      expect(orderUrls.at(-1)).toContain('/api/runs/7/orders?date=2026-11-06');
      expect(optionTexts(bucketSelect())).toEqual([
        'Automatic',
        'Bucket 1 · 10 sh · Bought $96.50 on 2026-11-02 · Target $98.50 · Stop $90.00',
        'Bucket 3 · 7 sh · Bought $88.00 on 2026-11-04',
      ]);
    });

    it('reads the orders again when the date changes', async () => {
      await sellOnTheSixth();
      const before = orderUrls.length;
      await type('manualDateInput', '2026-11-09');
      expect(orderUrls.length).toBe(before + 1);
      expect(orderUrls.at(-1)).toContain('date=2026-11-09');
    });

    it('a failed read leaves the options as they were', async () => {
      ordersStatus = 500;
      await sellOnTheSixth();
      expect(optionTexts(bucketSelect())[1]).toBe('Bucket 1 · 10 sh · Bought $96.50 on 2026-11-02');
    });

    it('a failed read still lets Add save the fill', async () => {
      ordersStatus = 500;
      await sellOnTheSixth();
      await choose(bucketSelect(), '0');
      await fillAndAdd();
      const body = postedBody();
      expect(body.side).toBe('sell');
      expect(body.bucketIdx).toBe(0);
      expect(body.filledOn).toBe('2026-11-06');
    });

    it('an answer for an earlier date that arrives after the later date\'s is ignored', async () => {
      holdDates = ['2026-11-06', '2026-11-09'];
      await render({ heldBuckets: DETAILED });
      await choose(element('manualSideSelect'), 'sell');
      await type('manualDateInput', '2026-11-06');
      await type('manualDateInput', '2026-11-09');
      const ninth = [{ ...ORDERS[0]!, id: 5, tradeDate: '2026-11-09', limitPrice: '990000' }];
      await release('2026-11-09', ninth);
      await release('2026-11-06', ORDERS);
      expect(optionTexts(bucketSelect())[1]).toBe('Bucket 1 · 10 sh · Bought $96.50 on 2026-11-02 · Target $99.00');
    });

    it('the orders of another date are not shown while the new date\'s read is pending', async () => {
      await sellOnTheSixth();
      expect(optionTexts(bucketSelect())[1]).toContain('Target $98.50');
      holdDates = ['2026-11-09'];
      await type('manualDateInput', '2026-11-09');
      expect(optionTexts(bucketSelect())[1]).toBe('Bucket 1 · 10 sh · Bought $96.50 on 2026-11-02');
      await release('2026-11-09', [{ ...ORDERS[0]!, id: 5, tradeDate: '2026-11-09', limitPrice: '990000' }]);
      expect(optionTexts(bucketSelect())[1]).toContain('Target $99.00');
    });

    it('reads no orders for a buy', async () => {
      await render({ heldBuckets: DETAILED });
      await type('manualDateInput', '2026-11-06');
      expect(orderUrls).toEqual([]);
    });
  });
});
