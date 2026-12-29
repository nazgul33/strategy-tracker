import { describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { lineWire, sideWire } from '../../testing/pendingView';
import { handOnlyText, noteText, sideReason, sourceWord } from './pendingReviewText';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('handOnlyText for an undated row', () => {
  it('says the day and the shot when the row was put on its screenshot\'s day', () => {
    const s = sideWire('L1', { handOnly: 'undated', tags: [{ t: 'undated', day: '2026-11-06', shot: 2, placed: true }] });
    expect(handOnlyText(t, 'undated', s)).toBe('no date read: put on 2026-11-06 with the other rows of shot 2');
  });

  it('says it stands alone when the row stayed on its stored day, or has no tag', () => {
    const stayed = sideWire('L1', { handOnly: 'undated', tags: [{ t: 'undated', day: '2026-11-10', shot: 1, placed: false }] });
    expect(handOnlyText(t, 'undated', stayed)).toBe('no date read: tick it by hand');
    expect(handOnlyText(t, 'undated')).toBe('no date read: tick it by hand');
  });
});

describe('handOnlyText for a booked fill of an assumed day', () => {
  it('words assumed-day-fill in both languages', () => {
    expect(handOnlyText(t, 'assumed-day-fill')).toBe('a booked fill of a day still assumed: delete it by hand, not with a button');
    expect(handOnlyText(ko, 'assumed-day-fill')).not.toBe(handOnlyText(t, 'assumed-day-fill'));
    expect(handOnlyText(ko, 'assumed-day-fill')).not.toMatch(/pendingView\.why/);
  });
});

describe('handOnlyText for a booked fill and for a linked row with no line', () => {
  it.each([
    ['from-screenshot', 'booked from a screenshot: tick it by hand to delete or replace it', '스크린샷으로 기록됨: 삭제하거나 교체하려면 직접 선택하세요'],
    ['from-broker', 'booked from the broker: tick it by hand to delete or replace it', '증권사 체결로 기록됨: 삭제하거나 교체하려면 직접 선택하세요'],
    [
      'linked-elsewhere',
      'the booked fill it updates is not on this line: a tick books it as a new fill and leaves that fill alone; Reject it if it is the same order',
      '이 행이 갱신하는 기록된 체결이 이 줄에 없음: 선택하면 새 체결로 기록되고 그 체결은 그대로 남습니다. 같은 주문이면 반려하세요',
    ],
  ] as const)('words %s in both languages', (reason, english, korean) => {
    expect(handOnlyText(t, reason)).toBe(english);
    expect(handOnlyText(ko, reason)).toBe(korean);
  });
});

describe('sourceWord for a broker row', () => {
  it('is broker on both sides, not screenshot', () => {
    const left = sideWire('L1', { source: 'broker', shot: null });
    const right = sideWire('R1', { source: 'broker', bucket: null });
    expect(sourceWord(t, left, 'left')).toBe('broker');
    expect(sourceWord(ko, left, 'left')).toBe('증권사');
    expect(sourceWord(t, right, 'right')).toBe('broker');
    expect(sourceWord(ko, right, 'right')).toBe('증권사');
  });
});

describe('sideReason for an account row dated after today', () => {
  it('names the row\'s own date in both languages', () => {
    const row = sideWire('L1', { source: 'broker', filledOn: '2026-12-30', disabled: 'after-today' });
    expect(sideReason(t, row, 'left', false)).toContain('2026-12-30');
    const korean = sideReason(ko, row, 'left', false)!;
    expect(korean).toContain('2026-12-30');
    expect(korean).not.toMatch(/pendingView\.off|\{date\}/);
    expect(korean).not.toBe(sideReason(t, row, 'left', false));
  });
});

describe('handOnlyText for a crossed line', () => {
  it('a correction says to dismiss it; a row keeps the order words', () => {
    const correction = sideWire('C7', { handOnly: 'crossed' });
    const row = sideWire('L41', { handOnly: 'crossed' });
    expect(handOnlyText(t, 'crossed', correction)).toBe('this correction would cross another line: dismiss it and take the screenshot again');
    expect(handOnlyText(ko, 'crossed', correction)).toBe('이 수정 제안은 다른 줄과 교차하게 됩니다: 무시하고 스크린샷을 다시 찍으세요');
    expect(handOnlyText(t, 'crossed', row)).toBe('the same order sits on a line that would cross another: booking it alone would book the order twice');
    expect(handOnlyText(t, 'crossed')).toBe(handOnlyText(t, 'crossed', row));
  });
});

describe('noteText for a fee', () => {
  const lines = (fee: [number | null, number | null]) => lineWire('update', sideWire('L1'), sideWire('R1'), { fee });

  it('words a changed fee as before', () => {
    expect(noteText(t, lines([39, 41]))).toBe('fee $0.39 → $0.41');
  });

  it('says a row with no fee resets the fill fee to the automatic fee, in both languages', () => {
    expect(noteText(t, lines([120, null]))).toBe('fee $1.20 → auto (row has no fee)');
    expect(noteText(ko, lines([120, null]))).toBe('수수료 $1.20 → 자동 (행에 수수료 없음)');
  });
});
