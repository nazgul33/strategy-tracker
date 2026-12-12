import { describe, expect, test } from 'bun:test';
import { makeLane } from '../src/wire/capture-lane';
import type { Lane } from '../src/wire/capture-lane';
import { asker, gated, silenced, tick } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';
import { PNG_B64 } from './wire-capture-fakes';

const pinned = (a: Asker, messageId: number, chatId = '777') =>
  a.handlers.onPhoto(chatId, { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);

const live = async (over: Parameters<typeof asker>[0] = {}) => {
  const gate = gated();
  const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, ...over });
  return { a, gate };
};

describe('a read runs off the update handler', () => {
  test('a press and /status are answered while a read is in flight', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await a.press('cs:1:m');
    await tick(() => gate.state.started === 1);
    expect(a.pending).toHaveLength(0);
    expect(a.handlers.laneIds()).toEqual(new Set([1]));

    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(false);
    await a.handlers.onStatus('777');
    expect(a.sent.length).toBeGreaterThan(0);

    await a.photo(11);
    expect(a.sent.at(-1)!.text).toBe('Which strategy is this screenshot for?');
    await a.press('cs:2:x');
    expect(a.choices[1]!.answer).toBe('cancel');
    expect(gate.state.started).toBe(1);

    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: '' } });
    expect(a.handlers.laneIds()).toEqual(new Set());
  });

  test('two pinned photos are read in order, one at a time', async () => {
    const { a, gate } = await live();
    await pinned(a, 10);
    await pinned(a, 11);
    await tick(() => gate.state.started === 1);
    expect(a.choices.map((c) => c.answer)).toEqual(['pinned', 'pinned']);
    expect(a.choices.map((c) => c.image.base64 === '')).toEqual([false, false]);
    expect(a.handlers.laneIds()).toEqual(new Set([1, 2]));

    gate.release();
    await tick(() => gate.state.started === 2);
    expect(a.choices.map((c) => c.image.base64 === '')).toEqual([true, false]);
    expect(a.handlers.laneIds()).toEqual(new Set([2]));

    gate.release();
    await a.handlers.settled();
    expect(gate.state.peak).toBe(1);
    expect(a.choices.map((c) => c.image.base64 === '')).toEqual([true, true]);
  });

  test('different chats read in parallel', async () => {
    const { a, gate } = await live();
    await pinned(a, 10, '777');
    await pinned(a, 11, '888');
    await tick(() => gate.state.started === 2);
    expect(gate.state.peak).toBe(2);
    gate.release();
    gate.release();
    await a.handlers.settled();
  });

  test('onChoice returns before any of three queued pinned reads finishes', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await pinned(a, 11);
    await pinned(a, 12);
    await pinned(a, 13);
    expect(gate.state.started).toBe(0);

    await a.press('cs:1:x');
    await tick(() => gate.state.started === 1);
    expect(a.choices.map((c) => c.answer)).toEqual(['cancel', 'pinned', 'pinned', 'pinned']);
    expect(a.pending).toHaveLength(0);
    expect(a.handlers.laneIds()).toEqual(new Set([2, 3, 4]));

    for (let i = 0; i < 3; i++) {
      gate.release();
      await tick(() => gate.state.started === Math.min(i + 2, 3) && (i === 2 || gate.state.running === 1));
    }
    await a.handlers.settled();
    expect(gate.state.peak).toBe(1);
    expect(a.choices.slice(1).every((c) => c.image.base64 === '')).toBe(true);
  });

  test('a pinned photo is parked before it is read and is re-queued at boot when the server stopped mid-read', async () => {
    const real = makeLane();
    // the lane of a server that stops after the claim: nothing runs until "boot" turns it on
    const flag = { running: false };
    const lane: Lane = { ...real, enqueue: (chatId, id, job) => (flag.running ? real.enqueue(chatId, id, job) : Promise.resolve()) };
    const { a, gate } = await live({ lane });
    await pinned(a, 10);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ pinnedRunId: 1, answer: 'pinned', image: { base64: PNG_B64 } });
    expect(gate.state.started).toBe(0);

    const requeued = await a.repos.captureChoiceRepo.requeueUnfinished();
    expect(requeued).toEqual([{ chatId: '777', count: 1 }]);
    expect(a.choices[0]!.answer).toBeNull();
    flag.running = true;
    await a.handlers.reportRequeued(requeued);
    await tick(() => gate.state.started === 1);
    gate.release();
    await real.settled();
    expect(a.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
  });

  test('typing is sent during a read and stops after it', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await a.press('cs:1:m');
    await tick(() => gate.state.started === 1);
    expect(a.typing.sent).toEqual([{ chatId: '777', action: 'typing' }]);
    expect(a.typing.ms).toEqual([4000]);
    expect(a.typing.fns).toHaveLength(1);
    a.typing.fns[0]!();
    await tick(() => a.typing.sent.length === 2);

    gate.release();
    await a.handlers.settled();
    expect(a.typing.stopped).toBe(1);
    expect(a.typing.fns).toHaveLength(0);
  });

  test('the timer stops when the read fails, and a failing typing signal does not stop the read', async () => {
    const { a, gate } = await live();
    a.typing.fail = true;
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await a.photo(10);
    await silenced(async () => {
      await a.press('cs:1:m');
      await tick(() => gate.state.started === 1);
      gate.release();
      await a.handlers.settled();
    });
    expect(a.typing.stopped).toBe(1);
    expect(a.sent.at(-1)!.text).toContain('Could not take in this screenshot');
  });

  test('inflight count is 1 during a lane read', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await a.press('cs:1:m');
    await tick(() => gate.state.started === 1);
    expect(a.inflight.count()).toBe(1);
    gate.release();
    await a.handlers.settled();
    expect(a.inflight.count()).toBe(0);
  });

  test('a claimed read counts as in flight from its claim: 2 while one read runs and a second waits in the lane', async () => {
    const { a, gate } = await live();
    await pinned(a, 10);
    await pinned(a, 11);
    await tick(() => gate.state.started === 1);
    expect(a.handlers.laneIds()).toEqual(new Set([1, 2]));
    expect(a.inflight.count()).toBe(2);
    gate.release();
    await tick(() => gate.state.started === 2);
    expect(a.inflight.count()).toBe(1);
    gate.release();
    await a.handlers.settled();
    expect(a.inflight.count()).toBe(0);
  });

  test('the count returns to 0 when a read throws', async () => {
    const { a, gate } = await live();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await pinned(a, 10);
    await pinned(a, 11);
    expect(a.inflight.count()).toBe(2);
    await silenced(async () => {
      await tick(() => gate.state.started === 1);
      gate.release();
      await tick(() => gate.state.started === 2);
      gate.release();
      await a.handlers.settled();
    });
    expect(a.inflight.count()).toBe(0);
  });
});

describe('a claim with a read behind it', () => {
  test('a read waiting in the lane is not re-queued by a later photo or blocking check', async () => {
    const { a, gate } = await live();
    await pinned(a, 10);
    await pinned(a, 11);
    await tick(() => gate.state.started === 1);
    expect(a.handlers.laneIds()).toEqual(new Set([1, 2]));
    await a.photo(12);
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.choices.map((c) => c.answer)).toEqual(['pinned', 'pinned', null]);
    expect(gate.state.started).toBe(1);
    gate.release();
    await tick(() => gate.state.started === 2);
    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
  });
});

describe('a press while the claimed read runs', () => {
  test('a second press on the same row is answered "already answered": the running read is not re-queued', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await a.press('cs:1:m');
    await tick(() => gate.state.started === 1);
    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual(['This question was already answered — nothing more was taken in. If no reply followed your first answer, send the screenshot again.']);
    expect(a.choices[0]!.answer).toBe('mr');
    expect(gate.state.started).toBe(1);
    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
  });
});

describe('the default lane', () => {
  test('handlers built without a lane do not wait for the read: a pinned onPhoto resolves before the vision is released', async () => {
    const gate = gated();
    const a = await asker({ lane: null, fetchImpl: gate.fetchImpl });
    await pinned(a, 10);
    await tick(() => gate.state.started === 1);
    expect(a.pending).toHaveLength(0);
    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
  });
});

describe('the lane', () => {
  test('a job that throws is logged, and the next one runs', async () => {
    const lane = makeLane();
    const ran: number[] = [];
    await silenced(async () => {
      await lane.enqueue('1', 1, async () => { throw new Error('boom'); });
      await lane.enqueue('1', 2, async () => { ran.push(2); });
      await lane.settled();
    });
    expect(ran).toEqual([2]);
    expect(lane.ids()).toEqual(new Set());
  });

  test('the inline lane waits for the job', async () => {
    const lane = makeLane({ inline: true });
    let done = false;
    await lane.enqueue('1', 1, async () => { await Promise.resolve(); done = true; });
    expect(done).toBe(true);
  });
});
