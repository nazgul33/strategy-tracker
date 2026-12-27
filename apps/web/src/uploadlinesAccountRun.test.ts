import { describe, expect, test } from 'bun:test';

import { ApiError } from './api';
import { lookup } from './i18n/catalog';
import { uploadErrorLines, uploadRetryable } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);

describe('an upload the server refuses because the run gets its fills from a broker account', () => {
  const error = new ApiError(409, 'account-run');

  test('is one refusal line that says screenshots are off, with no link', () => {
    expect(uploadErrorLines(error, en).map(({ tone, depth, text, href }) => ({ tone, depth, text, href }))).toEqual([
      { tone: 'error', depth: 0, text: 'This run gets its fills from its broker account: screenshots are off.', href: undefined },
    ]);
  });

  test('is not offered a retry: the answer would be the same', () => {
    expect(uploadRetryable({ error })).toBe(false);
  });
});
