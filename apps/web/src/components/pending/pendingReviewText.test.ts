import { describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { sideWire } from '../../testing/pendingView';
import { handOnlyText } from './pendingReviewText';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);

describe('handOnlyText for an undated row', () => {
  it('says the day and the shot when the row was put on its screenshot\'s day', () => {
    const s = sideWire('L1', { handOnly: 'undated', tags: [{ t: 'undated', day: '2026-11-06', shot: 2, placed: true }] });
    expect(handOnlyText(t, 'undated', s)).toBe('no date read: put on 2026-11-06 with the other rows of shot 2');
  });

  it('says it stands alone when the row stayed on its stored day, or has no tag', () => {
    const stayed = sideWire('L1', { handOnly: 'undated', tags: [{ t: 'undated', day: '2026-11-10', shot: 1, placed: false }] });
    expect(handOnlyText(t, 'undated', stayed)).toBe('no date read: tick it by hand');
    expect(handOnlyText(t, 'undated')).toBe('no date read: tick it by hand');
  });
});
