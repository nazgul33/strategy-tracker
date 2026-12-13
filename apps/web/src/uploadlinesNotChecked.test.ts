import { describe, expect, test } from 'bun:test';

import { lookup } from './i18n/catalog';
import { captureEventLines, uploadItemLines, uploadRetryable } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);
const view = (lines: ReturnType<typeof captureEventLines>) => lines.map(({ tone, depth, text, href }) => ({ tone, depth, text, href }));

describe('a screenshot that could not be checked for personal data', () => {
  const event = { type: 'not-checked' } as const;

  test('is one refusal line saying nothing was kept or added', () => {
    expect(view(captureEventLines(event, en))).toEqual([
      { tone: 'error', depth: 0, text: 'The screenshot could not be checked for personal data, so it was not kept and nothing was added. Upload it again.', href: undefined },
    ]);
  });

  test('is worded in Korean', () => {
    expect(view(captureEventLines(event, ko))[0]!.text).toMatch(/개인정보/);
  });

  test('is the upload item\'s result and may be retried (a second read can answer)', () => {
    expect(uploadItemLines({ events: [event] }, en)).toHaveLength(1);
    expect(uploadRetryable({ events: [event] })).toBe(true);
  });
});
