import { describe, expect, it } from 'bun:test';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { lookup } from './catalog';
import en from './en.json';
import ko from './ko.json';

const KEYS = ['settingsVisionTimeoutHint', 'settingsErr.invalid visionTimeoutSec'] as const;
const RANGE = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };

describe('the vision time limit in the catalogs', () => {
  it('holds no number of its own: the range comes from the core constants', () => {
    for (const catalog of [en, ko]) {
      for (const key of KEYS) {
        expect(catalog[key]).toContain('{min}');
        expect(catalog[key]).toContain('{max}');
        expect(catalog[key]).not.toMatch(/\d/);
      }
    }
  });

  it('is worded with the range in English and Korean', () => {
    expect(lookup('en', KEYS[0], RANGE)).toBe('5 to 240. Applies to the next screenshot, on the web and on Telegram.');
    expect(lookup('ko', KEYS[0], RANGE)).toBe('5에서 240까지. 다음 스크린샷부터 웹과 Telegram 모두에 적용됩니다.');
    expect(lookup('en', KEYS[1], RANGE)).toBe('Enter a whole number of seconds from 5 to 240.');
    expect(lookup('ko', KEYS[1], RANGE)).toBe('5에서 240 사이의 정수(초)를 입력하세요.');
  });
});
