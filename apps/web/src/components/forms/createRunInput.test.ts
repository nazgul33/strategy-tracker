import { describe, expect, it } from 'bun:test';
import { buildCreateRun, type CreateRunFields } from './createRunInput';

const GOOD: CreateRunFields = {
  broker: { kind: 'mpop' },
  name: '',
  ticker: 'tqqq',
  pool: '1000',
  cost: '0.05',
  bucketCount: '',
  buyGap: '',
  sellGap: '',
  cutLoss: '',
  seedCash: '',
  seedRows: [],
};
const ROW = { shares: '10', buyPrice: '50', filledOn: '2026-11-02' };

const run = (patch: Partial<CreateRunFields>) => buildCreateRun({ ...GOOD, ...patch });
const key = (patch: Partial<CreateRunFields>) => run(patch).errorKey;

describe('buildCreateRun errors, in the order of the checks', () => {
  it('names the broker before anything else when none is chosen', () => {
    expect(key({ broker: { kind: 'unset' } })).toBe('broker.field.required');
    expect(key({ broker: { kind: 'unset' }, ticker: '', pool: '0' })).toBe('broker.field.required');
  });

  it('names the ticker first, even when every later field is bad too', () => {
    const bad = { ticker: '', pool: '0', cost: 'x', bucketCount: '1', seedRows: [{ shares: '0', buyPrice: '', filledOn: '' }] };
    expect(key(bad)).toBe('runInvalidTicker');
    expect(key({ ...bad, ticker: 'TOO.LONG.TICKER' })).toBe('runInvalidTicker');
    expect(key({ ...bad, ticker: 'A1' })).toBe('runInvalidTicker');
  });

  it('then the pool', () => {
    const bad = { pool: '0', cost: 'x', bucketCount: '1', seedRows: [{ shares: '0', buyPrice: '', filledOn: '' }] };
    expect(key(bad)).toBe('runInvalidPool');
    expect(key({ ...bad, pool: '' })).toBe('runInvalidPool');
    expect(key({ ...bad, pool: '-5' })).toBe('runInvalidPool');
  });

  it('then the cost', () => {
    const bad = { cost: '0.0001', bucketCount: '1', seedRows: [{ shares: '0', buyPrice: '', filledOn: '' }] };
    expect(key(bad)).toBe('runInvalidCostPpm');
    expect(key({ ...bad, cost: '' })).toBe('runInvalidCostPpm');
    expect(key({ ...bad, cost: '101' })).toBe('runInvalidCostPpm');
  });

  it('then the bucket count: blank is fine, 2 to 20 whole', () => {
    const rows = [{ shares: '0', buyPrice: '', filledOn: '' }];
    for (const n of ['1', '21', '2.5', 'x']) expect(key({ bucketCount: n, seedRows: rows })).toBe('runInvalidBucketCount');
    expect(key({ bucketCount: '2', seedRows: rows })).toBe('manualInvalidQty');
    expect(key({ bucketCount: '20', seedRows: rows })).toBe('manualInvalidQty');
  });

  it("then each seed row's quantity, price and date, in that order, row by row", () => {
    const bad = { shares: '0', buyPrice: '0', filledOn: 'soon' };
    expect(key({ seedRows: [bad] })).toBe('manualInvalidQty');
    expect(key({ seedRows: [{ ...bad, shares: '1.5' }] })).toBe('manualInvalidQty');
    expect(key({ seedRows: [{ ...bad, shares: '3' }] })).toBe('manualInvalidPrice');
    expect(key({ seedRows: [{ ...bad, shares: '3', buyPrice: '5' }] })).toBe('manualInvalidDate');
    expect(key({ seedRows: [{ ...bad, shares: '3', buyPrice: '5', filledOn: '2026-1-2' }] })).toBe('manualInvalidDate');
    expect(key({ seedRows: [ROW, bad], seedCash: 'x' })).toBe('manualInvalidQty');
    expect(key({ seedRows: [ROW, { ...ROW, buyPrice: '' }], seedCash: 'x' })).toBe('manualInvalidPrice');
  });

  it('a row with nothing typed is not a row', () => {
    const blank = { shares: '', buyPrice: '', filledOn: '' };
    expect(key({ seedRows: [blank, blank] })).toBeUndefined();
    expect(key({ seedRows: [blank, { ...ROW, shares: '' }] })).toBe('manualInvalidQty');
  });

  it('then the cash: required with rows, invalid when typed but unparsable', () => {
    expect(key({ seedRows: [ROW] })).toBe('seedCashRequired');
    expect(key({ seedRows: [ROW], seedCash: 'x' })).toBe('seedCashInvalid');
    expect(key({ seedRows: [ROW], seedCash: '-1' })).toBe('seedCashInvalid');
    expect(key({ seedCash: 'x' })).toBe('seedCashInvalid');
  });
});

describe('buildCreateRun input', () => {
  it("a chosen account's id goes into the input; mPOP gives none", () => {
    expect((run({ broker: { kind: 'account', id: 3 } }) as { input: { brokerAccountId?: number } }).input.brokerAccountId).toBe(3);
    expect((run({}) as { input: { brokerAccountId?: number } }).input.brokerAccountId).toBeUndefined();
  });

  it('an empty name becomes the upper-cased ticker, a typed one is trimmed and kept', () => {
    expect((run({ name: '   ' }) as { input: { name: string; ticker: string } }).input).toMatchObject({ name: 'TQQQ', ticker: 'TQQQ' });
    expect((run({ name: '  My run ', ticker: ' soxl ' }) as { input: { name: string; ticker: string } }).input).toMatchObject({
      name: 'My run',
      ticker: 'SOXL',
    });
  });

  it('a valid input without a seed is the body the form posts: cents, ppm, no seed', () => {
    expect(
      run({ bucketCount: '8', buyGap: '2.5', sellGap: '3', cutLoss: '3.5', name: 'Core' }),
    ).toEqual({
      input: {
        name: 'Core',
        ticker: 'TQQQ',
        costPpm: 500,
        poolCents: 100_000,
        bucketCount: 8,
        buyGapPpm: 25_000,
        sellGapPpm: 30_000,
        cutLossPpm: 35_000,
        seed: undefined,
      },
      figures: null,
    });
  });

  it('blank optional fields are an undefined bucket count and zero gaps and cut-loss', () => {
    const { input } = run({}) as { input: { bucketCount?: number; buyGapPpm: number; sellGapPpm: number; cutLossPpm: number } };
    expect(input).toMatchObject({ bucketCount: undefined, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0 });
  });

  it('a seed is sent with its rows and cash', () => {
    const res = run({ pool: '1000', seedCash: '500', seedRows: [{ shares: '10', buyPrice: '50', filledOn: '2026-11-02' }] });
    const seed = (res as { input: { seed?: unknown } }).input.seed as { cashCents: number; buckets: unknown[] };
    expect(seed.cashCents).toBe(50_000);
    expect(seed.buckets).toEqual([{ shares: 10, buyPrice: '50', filledOn: '2026-11-02' }]);
    expect(res.errorKey).toBeUndefined();
  });

  it('a seed with rows and cash 0 carries cashCents 0', () => {
    const res = run({ seedCash: '0', seedRows: [ROW] }) as { input: { seed: { cashCents: number; buckets: unknown[] } } };
    expect(res.input.seed.cashCents).toBe(0);
    expect(res.input.seed.buckets).toHaveLength(1);
  });

  it('a seed with cash only has no buckets but still carries cashCents', () => {
    const res = run({ pool: '1000', seedCash: '1000' }) as { input: { seed: unknown }; figures: unknown };
    expect(res.input.seed).toEqual({ cashCents: 100_000, buckets: [] });
    expect(res.figures).toBeNull();
  });

  it('no rows and no cash text is no seed at all', () => {
    expect((run({ seedCash: '   ' }) as { input: { seed?: unknown } }).input.seed).toBeUndefined();
  });

  it('a seeded pool that differs from the entered one returns the figures to confirm', () => {
    const res = run({ pool: '1000', seedCash: '400' }) as { figures: { poolCents: number; cashCents: number; enteredCents: number } };
    expect(res.figures).toMatchObject({ poolCents: 40_000, cashCents: 40_000, enteredCents: 100_000 });
  });

  it('a seeded pool of 0 gives seedPoolInvalid', () => {
    expect(key({ pool: '1000', seedCash: '0' })).toBe('seedPoolInvalid');
    expect(key({ pool: '1000', seedCash: '0.00' })).toBe('seedPoolInvalid');
  });
});
