import { describe, expect, test } from 'bun:test';

import { ApiError } from './api';
import { lookup } from './i18n/catalog';
import { uploadErrorLines, uploadRetryable } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('an upload the server refuses because the run gets its fills from a broker account', () => {
  const error = new ApiError(409, 'account-run');

  test('is one refusal line that says screenshots are off, with no link', () => {
    expect(uploadErrorLines(error, en).map(({ tone, depth, text, href }) => ({ tone, depth, text, href }))).toEqual([
      { tone: 'error', depth: 0, text: 'This run gets its fills from its broker account: screenshots are off.', href: undefined },
    ]);
  });

  test('is worded in Korean', () => {
    expect(uploadErrorLines(error, ko)[0]!.text).toBe('이 런은 증권사 계좌에서 체결을 받습니다. 스크린샷은 꺼져 있습니다.');
  });

  test('is not offered a retry: the answer would be the same', () => {
    expect(uploadRetryable({ error })).toBe(false);
  });
});
