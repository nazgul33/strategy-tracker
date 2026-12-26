import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const { act } = await import('react');
const { fillDialogBucketHarness } = await import('../../testing/mrFillDialogBucket');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = await fillDialogBucketHarness();

describe('MrFillDialog bucket selector', () => {
  h.hooks();
  const { element, bucketSelect, optionTexts, choose, type, fillAndAdd, postedBody, render } = h;

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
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
      expect(orderUrls.at(-1)).toContain('/api/mr/runs/7/orders?date=2026-11-06');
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
