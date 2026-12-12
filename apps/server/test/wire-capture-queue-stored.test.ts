import { describe, expect, test } from 'bun:test';
import { makeQueueHandlers } from '../src/wire/capture-queue';
import { storedRows } from '../src/wire/capture-queue-parts';
import type { CaptureEvent } from '../src/wire/capture-route';
import { makeChoiceFakes } from './capture-choice-fakes';
import { PNG_B64 } from './wire-capture-fakes';
import { silenced } from './wire-capture-question-fixture';

const base = { side: 'buy' as const, ticker: 'TQQQ', shares: 3, extractedPrice: '45.15', extractedFee: null, filledOn: '2026-11-10' };
const booked = (correction: unknown) => ({ ...base, matchedKind: 'booked' as const, bookedId: 7, bookedPrice: '45.10', correction }) as never;
const pending = { ...base, matchedKind: 'pending' as const, pendingId: 4, pendingPrice: '45.10' } as never;
const outcome = (o: unknown): CaptureEvent => ({ type: 'outcome', runId: 1, ticker: 'TQQQ', outcome: o as never });

describe('storedRows', () => {
  test('a conflict with a booked fill and an open correction stored a row for Pending', () => {
    expect(storedRows(outcome({ conflicts: [booked({ id: 3, status: 'open' })] }))).toBe(true);
    expect(storedRows(outcome({ pending: [], conflicts: [booked({ id: 3, status: 'open' })] }))).toBe(true);
  });

  test('conflicts without an open correction, duplicates and rejected reads stored none', () => {
    expect(storedRows(outcome({ conflicts: [booked({ id: 3, status: 'dismissed' })] }))).toBe(false);
    expect(storedRows(outcome({ conflicts: [booked({ id: null, status: 'fill-gone' })] }))).toBe(false);
    expect(storedRows(outcome({ conflicts: [booked(null)] }))).toBe(false);
    expect(storedRows(outcome({ conflicts: [pending] }))).toBe(false);
    expect(storedRows(outcome('duplicate'))).toBe(false);
    expect(storedRows(outcome('rejected'))).toBe(false);
  });

  test('pending fills and waiting VR or IB fills still count', () => {
    expect(storedRows(outcome({ pending: [{}] }))).toBe(true);
    expect(storedRows({ type: 'vr-outcome', runId: 1, ticker: 'T', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } })).toBe(true);
    expect(storedRows({ type: 'vr-outcome', runId: 1, ticker: 'T', outcome: { waiting: 0, dropped: 2, possibleDuplicates: 0 } })).toBe(false);
  });
});

describe('a conflicts-only outcome whose reply fails', () => {
  test('with an open correction the fallback says it was taken in; without one it says nothing was added', async () => {
    for (const [correction, key] of [[{ id: 3, status: 'open' }, 'reply-failed'], [{ id: 3, status: 'dismissed' }, 'none']] as const) {
      const fakes = makeChoiceFakes();
      const sent: string[] = [];
      const handlers = makeQueueHandlers({
        repos: { captureChoiceRepo: fakes.captureChoiceRepo }, lang: 'en', chatIds: [], today: () => '2026-11-10', now: () => new Date('2026-11-10T15:00:00Z'),
        send: async (_c, text) => { sent.push(text); },
        route: async (_req, emit) => { await emit(outcome({ conflicts: [booked(correction)] })); },
        reply: async () => { throw new Error('telegram rejected the message'); },
      });
      await silenced(async () => { await handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 5); });
      await handlers.settled();
      expect(sent.at(-1)).toContain(key === 'none' ? 'added no new pending fills' : 'was taken in for run #1');
    }
  });
});
