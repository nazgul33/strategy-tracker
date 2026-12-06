import { describe, expect, test } from 'bun:test';

import en from './i18n/en.json';
import ko from './i18n/ko.json';

const enEntries = en as Record<string, string>;
const koEntries = ko as Record<string, string>;

const STATES = ['upcoming', 'recorded', 'owner', 'waiting', 'decision', 'dismissed', 'gone'];
const NEW_KEYS = [
  'ib.blocked.splitExpected', 'ib.blocked.splitPending', 'ib.expected.dismiss', 'ib.expected.enter', 'ib.expected.text',
  'settings.bars.restartExplained', 'settings.bars.state.terms-changed-calendar', 'settings.bars.state.terms-changed-lagging',
  'settings.decisions.ack', 'settings.decisions.contextCalendar', 'settings.decisions.contextLagging', 'settings.decisions.decided',
  'settings.decisions.dismiss', 'settings.decisions.notSeen', 'settings.decisions.notSeenRestarted', 'settings.decisions.pricesChanged',
  'settings.decisions.pricesChangedOld', 'settings.decisions.ratiosDiffer', 'settings.decisions.title', 'settings.decisions.watch',
  'settings.splits.colDay', 'settings.splits.colRatio', 'settings.splits.empty', 'settings.splits.neverRead', 'settings.splits.ratio',
  'settings.splits.ratioRaw', 'settings.splits.readAt', 'settings.splits.restore', 'settings.splits.stale', 'settings.splits.title',
  ...STATES.map((s) => `settings.splits.state.${s}`),
];

describe('the split calendar texts', () => {
  test('every key is in both catalogs, with the same placeholders', () => {
    const placeholders = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of NEW_KEYS) {
      expect(typeof enEntries[key], key).toBe('string');
      expect(typeof koEntries[key], key).toBe('string');
      expect(placeholders(koEntries[key]!), key).toEqual(placeholders(enEntries[key]!));
    }
  });

  test('a Korean text is not the English one, except the quoted raw ratio', () => {
    for (const key of NEW_KEYS.filter((k) => k !== 'settings.splits.ratioRaw')) expect(koEntries[key], key).not.toBe(enEntries[key]);
  });

  test('the state of an entry a run answered is worded in both languages', () => {
    expect(enEntries['settings.splits.state.run']).toBe('Answered on a run');
    expect(koEntries['settings.splits.state.run']).toBe('런에서 답함');
  });

  test('the list is titled as Telegram calls it', () => {
    expect(enEntries['settings.decisions.title']).toBe('Needs your decision');
    expect(koEntries['settings.decisions.title']).toBe('결정이 필요한 항목');
  });

  test('the Korean ratios-differ text says recorded, as the English does', () => {
    expect(enEntries['settings.decisions.ratiosDiffer']).toContain('which is what is recorded');
    expect(koEntries['settings.decisions.ratiosDiffer']).toContain('기록된 것은 이쪽입니다');
    expect(koEntries['settings.decisions.ratiosDiffer']).not.toContain('적용');
  });

  test('the split hint of the candle table is gone', () => {
    for (const key of ['settings.bars.holdSplit', 'settings.bars.holdReverse']) {
      expect(key in enEntries).toBe(false);
      expect(key in koEntries).toBe(false);
    }
  });
});
