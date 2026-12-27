import { describe, expect, it } from 'bun:test';

import { ApiError, NetworkError } from './api';
import { lookup } from './i18n/catalog';
import { visionReviewErrorText } from './visionreviewerrors';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('visionReviewErrorText', () => {
  const worded: Array<[string, unknown, string]> = [
    ['a 5xx status is a server error with its code', new ApiError(500, 'boom' as never), en('visionReviewErr.server', { code: 'boom' })],
    ['an http-5xx code is one even under a lower status', new ApiError(400, 'http-502'), en('visionReviewErr.server', { code: 'http-502' })],
    ['any other ApiError is a failed request with its code', new ApiError(409, 'whatever' as never), en('visionReviewErr.other', { code: 'whatever' })],
    ['a marked screenshot cannot be deleted', new ApiError(409, 'sample-marked'), en('visionReviewErr.sampleMarked')],
    ['rows still waiting', new ApiError(409, 'rows-waiting'), en('visionReviewErr.rowsWaiting')],
    ['a mask needs a box', new ApiError(400, 'invalid-rects'), en('visionReviewErr.invalidRects')],
    ['a type the mask cannot read', new ApiError(422, 'undecodable'), en('visionReviewErr.undecodable')],
    ['an unreachable server', new NetworkError('Failed to fetch'), en('errNetwork')],
    ['a plain Error keeps its message', new Error('x'), 'x'],
    ['anything else keeps its text', 'raw', 'raw'],
  ];
  for (const [name, error, text] of worded) {
    it(name, () => {
      expect(visionReviewErrorText(error, en)).toBe(text);
    });
  }

  it('words the server error in Korean', () => {
    const text = visionReviewErrorText(new ApiError(500, 'boom' as never), ko);
    expect(text).toBe('서버 오류가 발생했습니다 (boom). 다시 시도하세요.');
  });
});
