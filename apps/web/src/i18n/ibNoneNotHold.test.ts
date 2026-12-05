import { describe, expect, it } from 'bun:test';
import { lookup } from './catalog';

describe('ibErr.ib-none-not-hold', () => {
  it('is worded in English and Korean', () => {
    expect(lookup('en', 'ibErr.ib-none-not-hold')).toBe('This date is before the day the split hold is about. Leave the date empty, or pick that day or later.');
    expect(lookup('ko', 'ibErr.ib-none-not-hold')).toBe('이 날짜는 분할 보류의 대상 날짜보다 이릅니다. 날짜를 비워 두거나 그날 이후로 고르세요.');
  });
});
