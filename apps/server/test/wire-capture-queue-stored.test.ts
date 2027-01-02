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
  test('counts waiting fills and conflicts with an open correction, and nothing else', () => {
    const vr = (waiting: number, dropped: number): CaptureEvent => ({ type: 'vr-outcome', runId: 1, ticker: 'T', outcome: { waiting, dropped, possibleDuplicates: 0 } });
    const cases: [string, CaptureEvent, boolean][] = [
      ['open correction', outcome({ conflicts: [booked({ id: 3, status: 'open' })] }), true],
      ['open correction, no pending', outcome({ pending: [], conflicts: [booked({ id: 3, status: 'open' })] }), true],
      ['dismissed correction', outcome({ conflicts: [booked({ id: 3, status: 'dismissed' })] }), false],
      ['fill gone', outcome({ conflicts: [booked({ id: null, status: 'fill-gone' })] }), false],
      ['no correction', outcome({ conflicts: [booked(null)] }), false],
      ['conflict with a pending row', outcome({ conflicts: [pending] }), false],
      ['duplicate', outcome('duplicate'), false],
      ['rejected', outcome('rejected'), false],
      ['pending fills', outcome({ pending: [{}] }), true],
      ['waiting VR fills', vr(1, 0), true],
      ['only dropped VR fills', vr(0, 2), false],
    ];
    expect(cases.map(([name, event]) => [name, storedRows(event)])).toEqual(cases.map(([name, , stored]) => [name, stored]));
  });
});

describe('a conflicts-only outcome whose reply fails', () => {
  test('with an open correction the fallback says it was taken in; without one it says nothing was added', async () => {
    for (const [correction, key] of [[{ id: 3, status: 'open' }, 'reply-failed'], [{ id: 3, status: 'dismissed' }, 'none']] as const) {
      const now = () => new Date('2026-11-10T15:00:00Z');
      const fakes = makeChoiceFakes(now);
      const sent: string[] = [];
      const handlers = makeQueueHandlers({
        repos: { captureChoiceRepo: fakes.captureChoiceRepo }, lang: 'en', chatIds: [], today: () => '2026-11-10', now,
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
