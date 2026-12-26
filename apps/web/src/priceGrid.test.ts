// priceGridLevels: the 1-2-5 ladder over the closes' range, in myriadths.
import { describe, expect, it } from 'bun:test';
import { priceGridLevels } from './priceGrid';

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
