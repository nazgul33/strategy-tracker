// The MR fill dialog's bucket select: what a sell and a buy offer, what each posts, and a bucket that changed under the dialog.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import { fillDto } from '../../testing/fillDialog';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const { fillDialogBucketHarness } = await import('../../testing/mrFillDialogBucket');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = await fillDialogBucketHarness();
const { element, bucketSelect, optionTexts, choose, fillAndAdd, postedBody, render } = h;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

// Bucket 1 (index 0) is held and can take more, bucket 2 (index 1) is force-sell, buckets 3 and 4 (index 2, 3) are empty.
const BUY = {
  initialSide: 'buy',
  heldBuckets: [
    { index: 0, shares: 10 },
    { index: 1, shares: 6 },
  ],
  mergeableBuckets: [{ index: 0, shares: 10 }],
  emptyBuckets: [2, 3],
};

describe('MrFillDialog bucket selector', () => {
  h.hooks();

  it("a sell offers Automatic and the run's held buckets, and Automatic posts no bucketIdx", async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    expect(optionTexts(bucketSelect())).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 3 · 7 sh']);
    expect(bucketSelect().value).toBe('');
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

  it("a sell's chosen bucket is kept through a switch to buy, and a buy posts no bucketIdx", async () => {
    await render();
    await choose(element('manualSideSelect'), 'sell');
    await choose(bucketSelect(), '2');
    await choose(element('manualSideSelect'), 'buy');
    await choose(element('manualSideSelect'), 'sell');
    expect(bucketSelect().value).toBe('2');
    await choose(element('manualSideSelect'), 'buy');
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('buy');
    expect('bucketIdx' in body).toBe(false);
  });

  it('edit mode has no bucket selector', async () => {
    await render({ fill: fillDto() });
    expect(element('manualBucketSelect')).toBeNull();
  });
});

describe('MrFillDialog bucket select for a buy', () => {
  h.hooks();

  it.each([
    [
      'lists Automatic, the buckets that can take more, then the empty ones, and no force-sell bucket',
      BUY,
      ['Automatic', 'Add to bucket 1 · 10 sh', 'Start bucket 3', 'Start bucket 4'],
    ],
    ['with no empty bucket offers only Automatic and the held buckets', { ...BUY, emptyBuckets: [] }, ['Automatic', 'Add to bucket 1 · 10 sh']],
    ['with no buckets to offer lists only Automatic', {}, ['Automatic']],
  ])('%s', async (_name, props, options) => {
    await render(props);
    expect(optionTexts(bucketSelect())).toEqual(options);
  });

  it('Automatic posts no bucketIdx', async () => {
    await render(BUY);
    await fillAndAdd();
    const body = postedBody();
    expect(body.side).toBe('buy');
    expect('bucketIdx' in body).toBe(false);
    expect('bucketIntent' in body).toBe(false);
  });

  it.each([
    ['start bucket 3', 2, 'start'],
    ['add to bucket 1', 0, 'add'],
  ])('%s posts bucketIdx %i', async (_name, bucketIdx, bucketIntent) => {
    await render(BUY);
    await choose(bucketSelect(), String(bucketIdx));
    await fillAndAdd();
    expect(postedBody()).toMatchObject({ side: 'buy', bucketIdx, bucketIntent });
  });

  it('the sell options are unchanged and a buy choice does not leak into a sell', async () => {
    await render(BUY);
    await choose(bucketSelect(), '2');
    await choose(element('manualSideSelect'), 'sell');
    expect(optionTexts(bucketSelect())).toEqual(['Automatic', 'Bucket 1 · 10 sh', 'Bucket 2 · 6 sh']);
    expect(bucketSelect().value).toBe('');
    await fillAndAdd();
    expect('bucketIdx' in postedBody()).toBe(false);
  });
});

describe('MrFillDialog when the chosen bucket changed', () => {
  h.hooks();

  it('words the refusal, asks the host to re-read the run, keeps the dialog open and resets the choice', async () => {
    let stale = 0;
    let saved = 0;
    let closed = 0;
    h.postFailure = { status: 409, error: 'bucket-changed' };
    await render({
      initialSide: 'buy',
      heldBuckets: [],
      mergeableBuckets: [],
      emptyBuckets: [2],
      onClose: () => void (closed += 1),
      onSaved: () => void (saved += 1),
      onStale: () => void (stale += 1),
    });
    await choose(bucketSelect(), '2');
    await fillAndAdd();

    expect(postedBody()).toMatchObject({ bucketIdx: 2, bucketIntent: 'start' });
    expect(byId('error')?.textContent).toBe('Bucket 3 changed since this page was read. Pick the bucket again.');
    expect(stale).toBe(1);
    expect(saved).toBe(0);
    expect(closed).toBe(0);
    expect(bucketSelect().value).toBe('');
  });
});
