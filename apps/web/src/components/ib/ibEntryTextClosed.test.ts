import { describe, expect, it } from 'bun:test';

import { lookup } from '../../i18n/catalog';
import { laterSplitTexts } from './ibEntryText';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('laterSplitTexts after a close', () => {
  it('an afterClose later split is worded ib.laterSplitClosed; others ib.laterSplit; a dto without afterClose reads as false', () => {
    const texts = laterSplitTexts(en, [
      { effectiveOn: '2026-12-20', ratioNum: 1, ratioDen: 4, afterClose: true },
      { effectiveOn: '2026-12-05', ratioNum: 2, ratioDen: 1, afterClose: false },
      { effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 2 },
    ]);
    expect(texts).toEqual([
      'The stock split 2-for-1 on 2026-12-05, after this cycle. Prices and share counts here are as they were then.',
      'The stock split 3-for-2 on 2026-12-10, after this cycle. Prices and share counts here are as they were then.',
      'The stock split 1-for-4 on 2026-12-20, after this run was closed. This run does not count it: its prices and share counts stay as they were.',
    ]);
  });

  it('is worded in Korean too', () => {
    expect(laterSplitTexts(ko, [{ effectiveOn: '2026-12-20', ratioNum: 1, ratioDen: 4, afterClose: true }])).toEqual([
      '이 런이 종료된 뒤 2026-12-20에 1대 4 주식 분할이 있었습니다. 이 런은 이를 반영하지 않으며 가격과 수량은 당시 기준 그대로입니다.',
    ]);
  });
});
