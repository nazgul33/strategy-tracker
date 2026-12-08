import { describe, expect, it } from 'bun:test';
import { ApiError } from '../api';
import type { ApiErrorCode } from '../api';
import { errorText } from '../errortext';
import { lookup } from './catalog';

const EN =
  'That day is the morning the cycle before ended on, and its end rests on the shares it held then: a split or a "Fix shares and price" dated that day belongs to the ended cycle, which cannot be changed.';
const KO =
  '그날은 이전 사이클이 끝난 날 아침이며, 그 종료는 그때 보유한 주식에 근거합니다. 그날 날짜의 분할이나 "수량과 가격 수정"은 끝난 사이클에 속하고, 끝난 사이클은 바꿀 수 없습니다.';

describe('ibErr.ib-end-morning-closed', () => {
  it('is worded in English and Korean', () => {
    expect(lookup('en', 'ibErr.ib-end-morning-closed')).toBe(EN);
    expect(lookup('ko', 'ibErr.ib-end-morning-closed')).toBe(KO);
  });

  it('errorText words the refusal with the ibErr prefix', () => {
    const err = new ApiError(422, 'ib-end-morning-closed' as ApiErrorCode);
    expect(errorText(err, (k, p) => lookup('en', k, p), 'ibErr')).toBe(EN);
    expect(errorText(err, (k, p) => lookup('ko', k, p), 'ibErr')).toBe(KO);
  });
});
