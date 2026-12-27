import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';
import type { VrCaptureOutcome } from '../src/domain/vr/capture';
import { vrCaptureMessage } from '../src/wire/vr-capture-message';

const msg = (outcome: VrCaptureOutcome, lang: Lang = 'en') => vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome }, lang);

const HEAD = "VR run #100001 TQQQ: fills waiting: 3. Confirm on the run's Pending tab in the web app.";
const DROPPED = 'Not added again, as already booked, waiting or rejected, or repeated in this screenshot: 2.';
const POSSIBLE = 'Marked as possible duplicates: 1. Check them before confirming.';
const SET_ASIDE = "Set aside until the cycle ends: 2. Bring one back on the run's Pending tab if it is new.";

describe('vrCaptureMessage in English', () => {
  test.each<[string, VrCaptureOutcome, string]>([
    ['fills waiting', { waiting: 3, dropped: 0, possibleDuplicates: 0 }, HEAD],
    ['waiting, dropped and possible duplicates, in that order', { waiting: 3, dropped: 2, possibleDuplicates: 1 }, `${HEAD}\n${DROPPED}\n${POSSIBLE}`],
    ['nothing waiting', { waiting: 0, dropped: 3, possibleDuplicates: 0 },
      'VR run #100001 TQQQ: nothing new to confirm. Fills in this screenshot not added again (already booked, waiting or rejected, or repeated in it): 3.'],
    ['a screenshot already taken in for the run', 'duplicate', 'VR run #100001 TQQQ: this screenshot was already taken in for this run. Nothing was added.'],
  ])('%s', (_name, outcome, expected) => {
    expect(msg(outcome)).toBe(expected);
  });
});

const named = (n: number): NonNullable<Extract<VrCaptureOutcome, object>['droppedFills']> =>
  Array.from({ length: n }, (_, i) => ({ side: i % 2 === 0 ? 'buy' as const : 'sell' as const, shares: i + 1, price: '44.39', date: '2026-11-09', orderPrice: i === 1 ? null : '44.39', kind: (['booked', 'waiting', 'rejected'] as const)[i % 3]! }));

describe('vrCaptureMessage names the fills the heuristic passes dropped', () => {
  test('one line each after the count (side, shares, price, day, order price, kind of entry), then what was set aside, then the possible duplicates', () => {
    expect(msg({ waiting: 3, dropped: 4, possibleDuplicates: 1, droppedFills: named(3), setAside: 2 })).toBe([
      HEAD,
      'Not added again, as already booked, waiting or rejected, or repeated in this screenshot: 4.',
      '• Buy 1 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a booked fill.',
      '• Sell 2 @ $44.39 on 2026-11-09: taken as the same as a waiting row.',
      '• Buy 3 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a rejected row.',
      SET_ASIDE,
      POSSIBLE,
    ].join('\n'));
  });

  test('up to 5 lines, then "and N more"', () => {
    const lines = msg({ waiting: 1, dropped: 8, possibleDuplicates: 0, droppedFills: named(8) }).split('\n');
    expect(lines).toHaveLength(1 + 1 + 5 + 1);
    expect(lines.at(-1)).toBe('…and 3 more.');
    expect(msg({ waiting: 1, dropped: 5, possibleDuplicates: 0, droppedFills: named(5) })).not.toContain('more');
  });

  test('with nothing waiting the named fills and the set-aside line follow the nothing-new line', () => {
    const lines = msg({ waiting: 0, dropped: 2, possibleDuplicates: 0, droppedFills: named(2), setAside: 2 }).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('nothing new to confirm');
    expect(lines.at(-1)).toBe(SET_ASIDE);
  });
});

describe('vrCaptureMessage in Korean', () => {
  test('the named fills, the rest of them as a count and the set-aside line are filled in', () => {
    const text = msg({ waiting: 1, dropped: 7, possibleDuplicates: 0, droppedFills: named(6), setAside: 2 }, 'ko');
    expect(text).toContain('기록된 체결');
    expect(text).toContain('…외 1건.');
    expect(text).toContain(t('vr-capture-set-aside', 'ko', { n: 2 }));
    expect(text).not.toContain('{');
    expect(t('vr-capture-set-aside', 'ko', { n: 2 })).not.toBe(t('vr-capture-set-aside', 'en', { n: 2 }));
  });

  const base = { id: 100001, ticker: 'TQQQ' };
  const cases: [string, VrCaptureOutcome, string][] = [
    ['none', { waiting: 0, dropped: 3, possibleDuplicates: 0 }, t('vr-capture-none', 'ko', { ...base, n: 3 })],
    ['duplicate', 'duplicate', t('vr-capture-duplicate', 'ko', base)],
  ];

  for (const [name, outcome, expected] of cases) {
    test(`${name}: uses the Korean catalog and fills every placeholder`, () => {
      const text = msg(outcome, 'ko');
      expect(text).toBe(expected);
      expect(text).toContain('100001');
      expect(text).toContain('TQQQ');
      expect(text).not.toContain('{');
      expect(text).not.toBe(msg(outcome, 'en'));
    });
  }

  test('the waiting message has the exact Korean text', () => {
    expect(msg({ waiting: 3, dropped: 0, possibleDuplicates: 0 }, 'ko')).toBe(
      "VR 런 #100001 TQQQ: 체결 3건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확인하세요.",
    );
  });
});
