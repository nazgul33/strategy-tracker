import { describe, expect, it } from 'bun:test';

import { ApiError } from './api';
import type { ApiErrorCode } from './api';
import { errorText } from './errortext';
import { lookup } from './i18n/catalog';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('errorText of a refusal after a close', () => {
  it('a 422 ib-run-closed-after with closedOn is worded with the date', () => {
    const err = new ApiError(422, 'ib-run-closed-after', { error: 'ib-run-closed-after', closedOn: '2026-12-09' });
    expect(errorText(err, en, 'ibErr')).toBe('This run was closed on 2026-12-09: nothing dated after that day can be booked or changed.');
    expect(errorText(err, ko, 'ibErr')).toBe('이 런은 2026-12-09에 종료되었습니다. 그 이후 날짜로는 기록하거나 바꿀 수 없습니다.');
  });

  it('a body without a closedOn string leaves the date out of the params', () => {
    const err = new ApiError(422, 'ib-run-closed-after', { closedOn: 5 });
    expect(errorText(err, en, 'ibErr')).toContain('This run was closed on {date}');
  });

  it('a 409 ib-run-closed is worded by the reworded text', () => {
    const err = new ApiError(409, 'ib-run-closed' as ApiErrorCode);
    expect(errorText(err, en, 'ibErr')).toBe("This run is closed: its settings, its cash and the owner's splits on it cannot be changed.");
    expect(errorText(err, ko, 'ibErr')).toBe('이 런은 종료되어 설정, 현금, 직접 입력한 분할을 바꿀 수 없습니다.');
  });
});
