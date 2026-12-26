// priceGridLevels: the 1-2-5 ladder over the closes' range, in myriadths.
// indexForViewBoxX: the pointer's viewBox x to the bar drawn there.
import { describe, expect, it } from 'bun:test';
import { indexForViewBoxX, priceGridLevels } from './priceGrid';

describe('priceGridLevels', () => {
  it('paces a $1.75 range with $0.50 levels', () => {
    expect(priceGridLevels(465000n, 482500n)).toEqual([465000n, 470000n, 475000n, 480000n]);
  });

  it('paces a $100-$200 range with $20 levels', () => {
    expect(priceGridLevels(1000000n, 2000000n)).toEqual([1000000n, 1200000n, 1400000n, 1600000n, 1800000n, 2000000n]);
  });

  it('paces a four-cent range with one-cent levels', () => {
    expect(priceGridLevels(500000n, 500400n)).toEqual([500000n, 500100n, 500200n, 500300n, 500400n]);
  });

  it('draws nothing for a flat or sub-myriadth range', () => {
    expect(priceGridLevels(470500n, 470500n)).toEqual([]);
    expect(priceGridLevels(500000n, 500001n)).toEqual([]);
  });
});

describe('indexForViewBoxX', () => {
  // Plot area: x runs from the pad (10) to width - pad (630).
  const args = { count: 21, width: 640, pad: 10 } as const;

  it('takes the left plot edge as the first bar', () => {
    expect(indexForViewBoxX(10, args)).toBe(0);
  });

  it('takes the right plot edge as the last bar', () => {
    expect(indexForViewBoxX(630, args)).toBe(20);
  });

  it('takes the plot midpoint as the middle bar', () => {
    expect(indexForViewBoxX(320, args)).toBe(10);
  });

  it('lands x = 615 on bar 20, not the unpadded 19', () => {
    expect(indexForViewBoxX(615, args)).toBe(20);
  });

  it('clamps positions outside the plot to the nearest bar', () => {
    expect(indexForViewBoxX(0, args)).toBe(0);
    expect(indexForViewBoxX(640, args)).toBe(20);
  });

  it('resolves a single bar to bar 0', () => {
    expect(indexForViewBoxX(0, { ...args, count: 1 })).toBe(0);
    expect(indexForViewBoxX(640, { ...args, count: 1 })).toBe(0);
  });
});
