import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const { fillDialogBucketHarness } = await import('../../testing/mrFillDialogBucket');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = await fillDialogBucketHarness();

describe('MrFillDialog bucket selector', () => {
  h.hooks();
  const { element, bucketSelect, optionTexts, choose, fillAndAdd, postedBody, render } = h;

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
    h.postFailure = { status: 422, error: 'bucket-not-held' };
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '0');
    await fillAndAdd();
    expect(element('error')?.textContent).toBe('This bucket is not currently held.');
  });

});
