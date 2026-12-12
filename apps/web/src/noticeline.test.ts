import { describe, expect, it } from 'bun:test';

// A test-only import: the web app does not depend on @st/telegram at runtime.
import { t } from '../../../packages/telegram/src/i18n';
import { ORIGINAL_ERROR_LABELS, noticeLine } from './noticeline';

const REFUSED = (label: string, detail: string) =>
  [
    'The vision service did not accept the request.',
    'In use: model m (Settings), URL u (env), key (Settings).',
    'This is a vision setup problem, not the screenshot.',
    `${label}${detail}`,
  ].join('\n');

describe('noticeLine', () => {
  it('pins the labels to the Telegram catalog', () => {
    const catalog = (['en', 'ko'] as const).map((lang) => t('capture-vision-original-error', lang, { detail: '' }));
    expect(catalog).toEqual([...ORIGINAL_ERROR_LABELS] as string[]);
  });

  it('a system notice shows its English Original error line as stored', () => {
    expect(noticeLine(null, REFUSED('Original error: ', "http 404: The model 'x' is not loaded"))).toBe("Original error: http 404: The model 'x' is not loaded");
  });

  it('a system notice shows its Korean Original error line as stored', () => {
    expect(noticeLine(null, REFUSED('원본 오류: ', 'http 429: 한도 초과'))).toBe('원본 오류: http 429: 한도 초과');
  });

  it('a system notice without such a line keeps its first non-blank line', () => {
    expect(noticeLine(null, '\n  Calendar conflict\nsecond')).toBe('Calendar conflict');
    expect(noticeLine(null, 'The vision service did not accept the request.\nIn use: model m')).toBe('The vision service did not accept the request.');
  });

  it('an empty original error keeps the first line', () => {
    expect(noticeLine(null, REFUSED('Original error: ', ''))).toBe('The vision service did not accept the request.');
  });

  it('a label in the middle of a line is not picked: the first line stays', () => {
    expect(noticeLine(null, 'First\nsee Original error: x')).toBe('First');
    expect(noticeLine(null, 'First\n참고 원본 오류: x')).toBe('First');
  });

  it('a run notice keeps its first line even with such a line', () => {
    expect(noticeLine(3, REFUSED('Original error: ', 'http 404'))).toBe('The vision service did not accept the request.');
  });
});
