// vrReviewAdapter: VR's words for a code of the press, whether a line or the run as a whole was refused.
import { describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import { lookup } from '../../i18n/catalog';
import { vrReviewAdapter } from './vrReviewAdapter';

describe('vrReviewAdapter words', () => {
  const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
  const adapter = vrReviewAdapter({ t, tickerOf: () => null, onEdit: () => {}, onReject: () => {} });
  const say = (code: string) => adapter.errorText(code, { key: '', error: code });

  it('words VR codes, split holds, the press codes and a run refused as a whole', () => {
    expect(adapter.strategy).toBe('vr');
    expect(adapter.testIdPrefix).toBe('vrReview');
    expect(say('vr-too-large')).toBe(en['vrErr.vr-too-large']);
    expect(say('fill-date-in-future')).toBe(en['vrErr.fill-date-in-future']);
    expect(say('invalid-price')).toBe(en['vrErr.invalid-price']);
    expect(say('split-held')).toBe(en['splitErr.split-held']);
    expect(say('split-answered')).toBe(en['splitErr.split-answered']);
    expect(say('pending-day-held')).toBe(en['pendingErr.pending-day-held']);
    expect(say('pending-view-changed')).toBe(en['pendingErr.pending-view-changed']);
    expect(say('run-closed')).toBe(en['fillErr.run-closed']);
    expect(say('invalid-body')).toBe(en['pendingErr.invalid-body']);
    expect(say('not found')).toBe(en['pendingErr.not-found']);
    expect(say('some-new-code')).toBe('The request failed (some-new-code).');
  });
});
