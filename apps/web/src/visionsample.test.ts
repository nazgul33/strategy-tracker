import { describe, expect, test } from 'bun:test';

import type { VisionSampleReadDto } from './api.types';
import { defaultIncluded, initialIncluded, rectFrom, toImagePixels } from './visionsample';

const read = (over: Partial<VisionSampleReadDto>): VisionSampleReadDto => ({
  id: 1, disposition: 'row', outcome: null, sampleExpected: false, side: 'buy', ticker: 'SOXL', shares: 3, price: '560600', filledOn: '2026-11-10', fee: null,
  orderType: null, orderPrice: null, orderedShares: null, orderTime: null, final: null, ...over,
});

describe('which reads the sample popup ticks', () => {
  test('confirmed, duplicate, conflict and set-aside reads are ticked; rejected, other-ticker and undecided ones are not', () => {
    const ticked = (over: Partial<VisionSampleReadDto>) => defaultIncluded(read(over));
    expect(ticked({ outcome: 'confirmed' })).toBe(true);
    expect(ticked({ disposition: 'duplicate' })).toBe(true);
    expect(ticked({ disposition: 'conflict' })).toBe(true);
    expect(ticked({ disposition: 'set-aside' })).toBe(true);
    expect(ticked({ outcome: 'rejected' })).toBe(false);
    expect(ticked({ disposition: 'other-ticker' })).toBe(false);
    expect(ticked({ disposition: 'row' })).toBe(false);
    expect(ticked({ disposition: 'copy' })).toBe(false);
  });

  test('a decision beats the disposition: a conflict that was dismissed is not ticked, one applied is', () => {
    expect(defaultIncluded(read({ disposition: 'conflict', outcome: 'rejected' }))).toBe(false);
    expect(defaultIncluded(read({ disposition: 'conflict', outcome: 'confirmed' }))).toBe(true);
  });

  test('a screenshot marked before shows what was chosen then, not the rules', () => {
    const reads = [read({ id: 1, outcome: 'confirmed', sampleExpected: false }), read({ id: 2, outcome: 'rejected', sampleExpected: true })];
    expect([...initialIncluded({ marked: false, reads })]).toEqual([1]);
    expect([...initialIncluded({ marked: true, reads })]).toEqual([2]);
  });
});

describe('the drawing tool maps the display to image pixels', () => {
  // A 1000 x 2000 image shown 250 wide and 500 high at (40, 100) on the page.
  const box = { left: 40, top: 100, width: 250, height: 500 };
  const natural = { width: 1000, height: 2000 };

  test('a point on the display scales by natural size over displayed size', () => {
    expect(toImagePixels({ clientX: 40, clientY: 100 }, box, natural)).toEqual([0, 0]);
    expect(toImagePixels({ clientX: 165, clientY: 350 }, box, natural)).toEqual([500, 1000]);
    expect(toImagePixels({ clientX: 290, clientY: 600 }, box, natural)).toEqual([1000, 2000]);
  });

  test('a point outside the picture is held at its edge, and a box with no size is refused', () => {
    expect(toImagePixels({ clientX: 0, clientY: 9999 }, box, natural)).toEqual([0, 2000]);
    expect(toImagePixels({ clientX: 100, clientY: 100 }, { ...box, width: 0 }, natural)).toBeNull();
  });

  test('a rectangle is made from two corners in any direction, and a click without a drag makes none', () => {
    expect(rectFrom([300, 500], [100, 200])).toEqual([100, 200, 200, 300]);
    expect(rectFrom([100, 200], [300, 500])).toEqual([100, 200, 200, 300]);
    expect(rectFrom([100, 200], [101, 900])).toBeNull();
    expect(rectFrom([100, 200], [900, 200])).toBeNull();
    expect(rectFrom([100, 200], [102, 203])).toEqual([100, 200, 2, 3]);
  });
});
