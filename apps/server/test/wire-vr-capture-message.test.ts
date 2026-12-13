import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';
import type { VrCaptureOutcome } from '../src/domain/vr/capture';
import { vrCaptureMessage } from '../src/wire/vr-capture-message';

const msg = (outcome: VrCaptureOutcome, lang: Lang = 'en') => vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome }, lang);

const HEAD = "VR run #100001 TQQQ: fills waiting: 3. Confirm on the run's Pending tab in the web app.";
const DROPPED = 'Not added again, as already booked, waiting or rejected, or repeated in this screenshot: 2.';
const POSSIBLE = 'Marked as possible duplicates: 1. Check them before confirming.';

describe('vrCaptureMessage in English', () => {
  test('fills waiting', () => {
    expect(msg({ waiting: 3, dropped: 0, possibleDuplicates: 0 })).toBe(HEAD);
  });

  test('fills waiting and some dropped', () => {
    expect(msg({ waiting: 3, dropped: 2, possibleDuplicates: 0 })).toBe(`${HEAD}\n${DROPPED}`);
  });

  test('fills waiting and a possible duplicate', () => {
    expect(msg({ waiting: 3, dropped: 0, possibleDuplicates: 1 })).toBe(`${HEAD}\n${POSSIBLE}`);
  });

  test('all three lines come in the order waiting, dropped, possible duplicates', () => {
    expect(msg({ waiting: 3, dropped: 2, possibleDuplicates: 1 })).toBe(`${HEAD}\n${DROPPED}\n${POSSIBLE}`);
  });

  test('nothing waiting', () => {
    expect(msg({ waiting: 0, dropped: 3, possibleDuplicates: 0 })).toBe(
      'VR run #100001 TQQQ: nothing new to confirm. Fills in this screenshot not added again (already booked, waiting or rejected, or repeated in it): 3.',
    );
  });

  test('a screenshot already taken in for the run says nothing was added and does not claim fills are waiting', () => {
    const text = msg('duplicate');
    expect(text).toBe('VR run #100001 TQQQ: this screenshot was already taken in for this run. Nothing was added.');
    expect(text).not.toContain('waiting');
  });
});

const named = (n: number): NonNullable<Extract<VrCaptureOutcome, object>['droppedFills']> =>
  Array.from({ length: n }, (_, i) => ({ side: i % 2 === 0 ? 'buy' as const : 'sell' as const, shares: i + 1, price: '44.39', date: '2026-11-09', orderPrice: i === 1 ? null : '44.39', kind: (['booked', 'waiting', 'rejected'] as const)[i % 3]! }));

describe('vrCaptureMessage names the fills the heuristic passes dropped', () => {
  test('one line each after the count, naming side, shares, price, day, order price and the kind of entry', () => {
    expect(msg({ waiting: 3, dropped: 4, possibleDuplicates: 1, droppedFills: named(3) })).toBe([
      HEAD,
      'Not added again, as already booked, waiting or rejected, or repeated in this screenshot: 4.',
      '• Buy 1 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a booked fill.',
      '• Sell 2 @ $44.39 on 2026-11-09: taken as the same as a waiting row.',
      '• Buy 3 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a rejected row.',
      POSSIBLE,
    ].join('\n'));
  });

  test('up to 5 lines, then "and N more"', () => {
    const lines = msg({ waiting: 1, dropped: 8, possibleDuplicates: 0, droppedFills: named(8) }).split('\n');
    expect(lines).toHaveLength(1 + 1 + 5 + 1);
    expect(lines.at(-1)).toBe('…and 3 more.');
    expect(msg({ waiting: 1, dropped: 5, possibleDuplicates: 0, droppedFills: named(5) })).not.toContain('more');
  });

  test('with nothing waiting the lines follow the nothing-new line; without droppedFills the message is counts only', () => {
    const lines = msg({ waiting: 0, dropped: 2, possibleDuplicates: 0, droppedFills: named(2) }).split('\n');
    expect(lines[0]).toContain('nothing new to confirm');
    expect(lines).toHaveLength(3);
    expect(msg({ waiting: 0, dropped: 2, possibleDuplicates: 0 }).split('\n')).toHaveLength(1);
  });

  test('in Korean every line is filled in', () => {
    const text = msg({ waiting: 1, dropped: 7, possibleDuplicates: 0, droppedFills: named(6) }, 'ko');
    expect(text).toContain('기록된 체결');
    expect(text).toContain('…외 1건.');
    expect(text).not.toContain('{');
  });
});

const SET_ASIDE = "Set aside until the cycle ends: 2. Bring one back on the run's Pending tab if it is new.";

describe('vrCaptureMessage says what was set aside', () => {
  test('a line after the dropped fills, before the possible duplicates, that says where to bring one back', () => {
    expect(msg({ waiting: 3, dropped: 2, possibleDuplicates: 1, droppedFills: named(2), setAside: 2 })).toBe([
      HEAD,
      DROPPED,
      '• Buy 1 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a booked fill.',
      '• Sell 2 @ $44.39 on 2026-11-09: taken as the same as a waiting row.',
      SET_ASIDE,
      POSSIBLE,
    ].join('\n'));
  });

  test('with nothing waiting it follows the named fills', () => {
    expect(msg({ waiting: 0, dropped: 2, possibleDuplicates: 0, droppedFills: named(2), setAside: 2 }).split('\n').at(-1)).toBe(SET_ASIDE);
  });

  test('no setAside, no line; in Korean the line is filled in', () => {
    expect(msg({ waiting: 3, dropped: 2, possibleDuplicates: 0 })).not.toContain('Set aside');
    const text = msg({ waiting: 0, dropped: 2, possibleDuplicates: 0, setAside: 2 }, 'ko');
    expect(text).toContain(t('vr-capture-set-aside', 'ko', { n: 2 }));
    expect(text).not.toContain('{');
    expect(t('vr-capture-set-aside', 'ko', { n: 2 })).not.toBe(t('vr-capture-set-aside', 'en', { n: 2 }));
  });
});

describe('vrCaptureMessage in Korean', () => {
  const base = { id: 100001, ticker: 'TQQQ' };
  const cases: [string, VrCaptureOutcome, string][] = [
    ['waiting', { waiting: 3, dropped: 0, possibleDuplicates: 0 }, t('vr-capture-waiting', 'ko', { ...base, n: 3 })],
    [
      'waiting and dropped',
      { waiting: 3, dropped: 2, possibleDuplicates: 0 },
      [t('vr-capture-waiting', 'ko', { ...base, n: 3 }), t('vr-capture-dropped', 'ko', { n: 2 })].join('\n'),
    ],
    [
      'waiting and possible duplicate',
      { waiting: 3, dropped: 0, possibleDuplicates: 1 },
      [t('vr-capture-waiting', 'ko', { ...base, n: 3 }), t('vr-capture-possible-dup', 'ko', { n: 1 })].join('\n'),
    ],
    [
      'all lines',
      { waiting: 3, dropped: 2, possibleDuplicates: 1 },
      [t('vr-capture-waiting', 'ko', { ...base, n: 3 }), t('vr-capture-dropped', 'ko', { n: 2 }), t('vr-capture-possible-dup', 'ko', { n: 1 })].join('\n'),
    ],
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

describe('vrCaptureMessage input', () => {
  test('a vr-outcome event can be passed in directly', () => {
    const event = { type: 'vr-outcome' as const, runId: 100001, ticker: 'TQQQ', outcome: { waiting: 3, dropped: 0, possibleDuplicates: 0 } };
    expect(vrCaptureMessage(event, 'en')).toBe(HEAD);
  });
});
