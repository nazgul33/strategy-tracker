import { describe, expect, it } from 'bun:test';
import { ApiError } from '../api';
import type { ApiErrorCode } from '../api';
import { errorText } from '../errortext';
import { lookup } from './catalog';

const EN =
  'This change would leave the run with fewer than 0 shares: the buys of the day whose close is not stored yet are not counted. Book that day first with "Edit and book" on the Pending tab, or, once its close is stored (from 17:00 New York), settle that day on the Pending tab and try again.';
const KO =
  '이 변경을 적용하면 보유 수량이 0주 미만이 됩니다. 종가가 아직 저장되지 않은 날의 매수는 반영되지 않았습니다. 확인 대기 탭에서 "수정 후 기록"으로 그날을 먼저 기록하거나, 종가가 저장된 뒤(뉴욕 시간 17:00부터) 확인 대기 탭에서 그날을 확정한 뒤 다시 시도하세요.';

describe('ibErr.ib-negative-shares-uncounted', () => {
  it('is worded in English and Korean', () => {
    expect(lookup('en', 'ibErr.ib-negative-shares-uncounted')).toBe(EN);
    expect(lookup('ko', 'ibErr.ib-negative-shares-uncounted')).toBe(KO);
  });

  it('errorText words the refusal with the ibErr prefix', () => {
    const err = new ApiError(422, 'ib-negative-shares-uncounted' as ApiErrorCode);
    expect(errorText(err, (k, p) => lookup('en', k, p), 'ibErr')).toBe(EN);
    expect(errorText(err, (k, p) => lookup('ko', k, p), 'ibErr')).toBe(KO);
  });
});
