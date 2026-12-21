import { describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { sideWire } from '../../testing/pendingView';
import { handOnlyText, sourceWord } from './pendingReviewText';

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('a broker row in the review', () => {
  it("a broker row's source word is broker on the left, not screenshot", () => {
    const s = sideWire('L1', { source: 'broker', shot: null });
    expect(sourceWord(en, s, 'left')).toBe('broker');
    expect(sourceWord(ko, s, 'left')).toBe('증권사');
  });

  it("a booked broker fill's source word is broker on the right", () => {
    const s = sideWire('R1', { source: 'broker', bucket: null });
    expect(sourceWord(en, s, 'right')).toBe('broker');
    expect(sourceWord(ko, s, 'right')).toBe('증권사');
  });

  it('the hand-only reason from-broker has its en and ko text', () => {
    expect(handOnlyText(en, 'from-broker')).toBe('booked from the broker: tick it by hand to delete or replace it');
    expect(handOnlyText(ko, 'from-broker')).toBe('증권사 체결로 기록됨: 삭제하거나 교체하려면 직접 선택하세요');
  });
});
