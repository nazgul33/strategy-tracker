import { describe, expect, it } from 'bun:test';

import type { IbCorrectionDto, IbSplitAnswerDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { correctionSetText, splitAnswerText } from './ibEntryText';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

const ANSWER = { id: 4, kind: 'manual', effectiveOn: '2026-12-08', ratioNum: null, ratioDen: null, shares: 16, avgPrice: '304300', amountCents: null } as IbSplitAnswerDto;
const CORRECTION = { id: 4, kind: 'manual', ratioNum: null, ratioDen: null, shares: 16, avgPrice: '304300', amountCents: null } as unknown as IbCorrectionDto;

describe('a manual split answer and its cash', () => {
  it('splitAnswerText names the cash of an answer that has one, as correctionSetText does', () => {
    expect(splitAnswerText(en, ANSWER)).toBe('16 shares at $30.43');
    expect(splitAnswerText(en, { ...ANSWER, amountCents: 1234 })).toBe('16 shares at $30.43, cash $12.34');
    expect(correctionSetText(en, { ...CORRECTION, amountCents: 1234 } as IbCorrectionDto)).toBe('16 shares at $30.43, cash $12.34');
  });

  it('0 shares has no price: "0 shares, cash $12.34", or "no shares" without cash, in both functions', () => {
    const zero = { ...ANSWER, shares: 0, avgPrice: '0' };
    expect(splitAnswerText(en, { ...zero, amountCents: 1234 })).toBe('0 shares, cash $12.34');
    expect(splitAnswerText(en, zero)).toBe('no shares');
    const corr = { ...CORRECTION, shares: 0, avgPrice: '0' } as IbCorrectionDto;
    expect(correctionSetText(en, { ...corr, amountCents: 1234 } as IbCorrectionDto)).toBe('0 shares, cash $12.34');
    expect(correctionSetText(en, corr)).toBe('no shares');
  });

  it('is worded in Korean too', () => {
    expect(ko('ib.corrManualCashOnly', { shares: 0, cash: '$12.34' })).toBe('0주, 현금 $12.34');
    expect(ko('ib.corrManualNoShares')).toBe('보유 수량 없음');
  });
});
