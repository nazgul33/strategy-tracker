import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from '../../api';
import { lookup } from '../../i18n/catalog';
import { CYCLE_END, CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { cycleEndBlockedLines, cycleEndBlockedText, cycleEndDayText, cycleEndOf, ibWriteErrorText } from './cycleEndText';

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('cycleEndBlockedText', () => {
  test('words a blocked refusal with one line per day', () => {
    const err = new ApiError(422, 'ib-cycle-end-blocked', CYCLE_END_BLOCKED_BODY);
    expect(cycleEndBlockedText(err, en)).toBe(CYCLE_END_BLOCKED_TEXT);
  });

  test('words it in Korean from the same catalog', () => {
    const err = new ApiError(422, 'ib-cycle-end-blocked', { days: [{ date: '2026-12-09', why: 'wait-close' }] });
    expect(cycleEndBlockedText(err, ko)).toBe(
      '이 기록으로 사이클이 끝나지만, 아직 가정대로 기록할 수 없는 날이 있습니다. 먼저 이 날들을 확정하세요:\n2026-12-09: 종가가 아직 반영되지 않았습니다. 반영된 뒤(뉴욕 시간 17:00부터) 다시 시도하세요',
    );
  });

  test('words a day whose screenshot rows still wait, in English and Korean', () => {
    const err = new ApiError(422, 'ib-cycle-end-blocked', { days: [{ date: '2026-12-04', why: 'rows-waiting' }] });
    expect(cycleEndBlockedText(err, en)!.split('\n').slice(1)).toEqual([
      '2026-12-04: screenshot rows of that day are still waiting; confirm or reject them on the Pending tab first',
    ]);
    expect(cycleEndBlockedText(err, ko)!.split('\n').slice(1)).toEqual([
      '2026-12-04: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 확인 대기 탭에서 확인하거나 반려하세요',
    ]);
  });

  test('shows a reason the web does not know as the date alone', () => {
    const err = new ApiError(422, 'ib-cycle-end-blocked', { days: [{ date: '2026-12-09', why: 'something-new' }, { date: '2026-12-10', why: 'wait-close' }] });
    expect(cycleEndBlockedText(err, en)!.split('\n').slice(1)).toEqual(['2026-12-09', en('ib.cycleEnd.why.waitClose', { date: '2026-12-10' })]);
  });

  test('is the refusal alone when the body lists no day, and null for any other error', () => {
    expect(cycleEndBlockedText(new ApiError(422, 'ib-cycle-end-blocked'), en)).toBe(en('ibErr.ib-cycle-end-blocked'));
    expect(cycleEndBlockedText(new ApiError(409, 'ib-cycle-ends', CYCLE_ENDS_BODY), en)).toBeNull();
    expect(cycleEndBlockedText(new NetworkError('offline'), en)).toBeNull();
    expect(cycleEndBlockedText(new Error('x'), en)).toBeNull();
  });
});

describe('cycleEndBlockedLines', () => {
  test('is the days of a blocked refusal, one line each, without the refusal\'s own line', () => {
    expect(cycleEndBlockedLines(en, CYCLE_END_BLOCKED_BODY.days)).toEqual(CYCLE_END_BLOCKED_TEXT.split('\n').slice(1));
  });
});

describe('ibWriteErrorText', () => {
  test('is the blocked text for the blocked refusal and the worded code for any other', () => {
    expect(ibWriteErrorText(new ApiError(422, 'ib-cycle-end-blocked', CYCLE_END_BLOCKED_BODY), en)).toBe(CYCLE_END_BLOCKED_TEXT);
    expect(ibWriteErrorText(new ApiError(422, 'ib-cycle-closed'), en)).toBe('This belongs to a cycle that has ended. An ended cycle cannot be changed.');
    expect(ibWriteErrorText(new ApiError(409, 'ib-cycle-ends', CYCLE_ENDS_BODY), en)).toBe('This ends the cycle. Accept it to go on.');
  });
});

describe('the warning texts', () => {
  test('a day lists its fills joined by a comma, or says nothing filled', () => {
    expect(CYCLE_END.book.map((day) => cycleEndDayText(en, day))).toEqual(CYCLE_END_TEXT.days);
    expect(cycleEndDayText(ko, CYCLE_END.book[0]!)).toBe('2026-12-08: 매도 6주 @ $73.04 (익절), 매수 3주 @ $60.00 (메인 매수)');
    expect(cycleEndDayText(ko, CYCLE_END.book[1]!)).toBe('2026-12-09: 체결 없음');
  });

  test('cycleEndOf reads the body and treats a missing or misshapen field as empty', () => {
    expect(cycleEndOf(CYCLE_ENDS_BODY)).toEqual(CYCLE_END);
    expect(cycleEndOf({ book: 'x', seq: '2' })).toEqual({ endsOn: '', seq: 0, book: [], token: '', leaves: [] });
  });

  test('cycleEndOf keeps the ids a rebookLater write moves, and leaves them out when there are none', () => {
    expect(cycleEndOf({ ...CYCLE_ENDS_BODY, later: [31, 'x', 32] }).later).toEqual([31, 32]);
    expect('later' in cycleEndOf({ ...CYCLE_ENDS_BODY, later: [] })).toBe(false);
  });
});
