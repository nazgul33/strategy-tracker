// The reverse-entered step names the threshold when it is not splits − 1.
import { describe, expect, it } from 'bun:test';

import type { IbExplainStep } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { explainSentence } from './explainText';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);

const step = (params: IbExplainStep['params']): IbExplainStep => ({ code: 'reverse-entered', params });

describe('explainSentence of reverse-entered', () => {
  it('words a custom threshold', () => {
    expect(explainSentence(tr('en'), step({ day: 1, on: '2026-12-08', reason: 't', above: '17.4' }))).toBe(
      'Reverse mode, day 1: entered on 2026-12-08 because T went above 17.4.',
    );
    expect(explainSentence(tr('ko'), step({ day: 1, on: '2026-12-08', reason: 't', above: '17.4' }))).toContain('17.4');
  });

  it('keeps the plain wording without `above`, and for the cash reason', () => {
    expect(explainSentence(tr('en'), step({ day: 1, on: '2026-12-08', reason: 't' }))).toBe(
      'Reverse mode, day 1: entered on 2026-12-08 because T went above the number of splits − 1.',
    );
    expect(explainSentence(tr('en'), step({ day: 1, on: '2026-12-08', reason: 'cash' }))).toBe(
      'Reverse mode, day 1: entered on 2026-12-08 because cash fell below one unit.',
    );
  });
});
