import { describe, expect, it } from 'bun:test';

import { SIM_TICKER_RE, simDefaults, simRangeError } from './ibSimForm';

const TODAY = '2026-12-02';

describe('simRangeError', () => {
  it('from is at most 730 days back', () => {
    expect(simRangeError('2024-12-01', '2026-12-01', TODAY)).toBe('ib.sim.invalidFrom');
    expect(simRangeError('2024-12-02', '2026-12-01', TODAY)).toBeNull();
  });

  it('from must be a real day', () => {
    expect(simRangeError('', '2026-12-01', TODAY)).toBe('ib.sim.invalidFrom');
    expect(simRangeError('2026-02-30', '2026-12-01', TODAY)).toBe('ib.sim.invalidFrom');
  });

  it('to is the last finished trading day or earlier', () => {
    expect(simRangeError('2026-01-05', '2026-12-02', TODAY)).toBe('ib.sim.invalidTo');
    expect(simRangeError('2026-01-05', '2026-12-01', TODAY)).toBeNull();
    expect(simRangeError('2026-01-05', 'x', TODAY)).toBe('ib.sim.invalidTo');
  });

  it('from after to, or a range with no trading day, is an invalid range', () => {
    expect(simRangeError('2026-11-20', '2026-11-19', TODAY)).toBe('ib.sim.invalidRange');
    expect(simRangeError('2026-11-28', '2026-11-29', TODAY)).toBe('ib.sim.invalidRange');
    expect(simRangeError('2026-11-28', '2026-11-30', TODAY)).toBeNull();
  });
});

describe('simDefaults', () => {
  it('a year back to the last finished trading day', () => {
    expect(simDefaults(TODAY)).toEqual({ from: '2025-12-02', to: '2026-12-01' });
    expect(simDefaults('2026-11-30')).toEqual({ from: '2025-11-30', to: '2026-11-27' });
  });
});

describe('SIM_TICKER_RE', () => {
  it('takes one ticker of letters, digits, dots and dashes', () => {
    for (const ok of ['TQQQ', 'BRK.B', 'BF-B', 'A1']) expect(SIM_TICKER_RE.test(ok)).toBe(true);
    for (const bad of ['', 'TQ QQ', 'TQQQ,SOXL', 'ABCDEFGHIJK', 'é']) expect(SIM_TICKER_RE.test(bad)).toBe(false);
  });
});
