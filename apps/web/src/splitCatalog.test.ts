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
  test('a Korean text is not the English one, except the quoted raw ratio', () => {
    for (const key of NEW_KEYS.filter((k) => k !== 'settings.splits.ratioRaw')) expect(koEntries[key], key).not.toBe(enEntries[key]);
  });
});
