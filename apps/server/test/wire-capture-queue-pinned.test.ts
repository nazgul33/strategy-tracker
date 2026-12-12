import { describe, expect, test } from 'bun:test';
import { buildChoiceKeyboard } from '@st/telegram';
import { PNG_B64 } from './wire-capture-fakes';
import { makeLane } from '../src/wire/capture-lane';
import { LABELS_EN, QUESTION_EN, QUEUED_EN, asker, gated, silenced, tick } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';

type Repo = Asker['repos']['captureChoiceRepo'];

// A pinned row at the front that nothing has taken in yet, as left behind by an earlier failed take-in.
const leftover = (a: Asker) => a.repos.captureChoiceRepo.park({
  chatId: '777', messageId: 5, pinnedRunId: 1, image: { base64: PNG_B64, mime: 'image/png' }, receivedOn: '2026-11-10',
});

// The read of the front row works `n - 1` times, then throws.
function frontFailsFrom(a: Asker, n: number): void {
  const repo = a.repos.captureChoiceRepo;
  const real = repo.front.bind(repo);
  let calls = 0;
  repo.front = async (...args: Parameters<Repo['front']>) => {
    if (++calls >= n) throw new Error('db down');
    return real(...args);
  };
}

describe('pinned photos are parked first and read on the lane', () => {
  const pinnedPhoto = (a: Asker, messageId: number) => a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);
  const live = async () => {
    const gate = gated();
    return { gate, a: await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl }) };
  };

  test('a pinned photo with nothing ahead is claimed at once and gets no "queued" line', async () => {
    const { a, gate } = await live();
    await pinnedPhoto(a, 10);
    expect(a.sent).toEqual([]);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ pinnedRunId: 1, answer: 'pinned', askedAt: null });
    await tick(() => gate.state.started === 1);
    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
  });

  test('a pinned photo behind an open question gets the "queued" line and is not read until the press', async () => {
    const { a, gate } = await live();
    await a.photo(10);
    await pinnedPhoto(a, 11);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN]);
    expect(gate.state.started).toBe(0);
    expect(a.choices[1]!.answer).toBeNull();
    await a.press('cs:1:x');
    await tick(() => gate.state.started === 1);
    expect(a.choices[1]!.answer).toBe('pinned');
    gate.release();
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
  });

  test('a new photo is asked about at once while a pinned read is in flight, with no "queued" line', async () => {
    const { a, gate } = await live();
    await pinnedPhoto(a, 10);
    await tick(() => gate.state.started === 1);
    await a.photo(11);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.sent[0]!.extra).toMatchObject({ reply_parameters: { message_id: 11 } });
    gate.release();
    await a.handlers.settled();
  });
});

const strategyButtons = (a: Asker) => a.sent.filter((m) => JSON.stringify(m.extra ?? {}).includes('cs:'));
const NOISE = [QUESTION_EN, QUEUED_EN, 'Choose a strategy for the screenshot first.'];
// what the chat was told besides the run's own take-in lines
const advice = (a: Asker) => a.sent.filter((m) => NOISE.includes(m.text));

describe('the front row read fails after a pinned row was taken in', () => {
  test('blocked is false and sends nothing; the pinned row was taken in', async () => {
    const a = await asker();
    await leftover(a);
    frontFailsFrom(a, 2);
    await silenced(async () => expect(await a.handlers.blocked('777')).toBe(false));
    expect(advice(a)).toEqual([]);
    expect(strategyButtons(a)).toEqual([]);
    expect(a.choices[0]!.answer).toBe('pinned');
    expect(a.vision.calls).toBe(1);
  });

  test('a new photo gets no "queued" line and no buttons for the answered row', async () => {
    const a = await asker();
    await leftover(a);
    frontFailsFrom(a, 2);
    await silenced(() => a.photo(12));
    expect(advice(a)).toEqual([]);
    expect(strategyButtons(a)).toEqual([]);
    expect(a.choices).toHaveLength(2);
    expect(a.choices[1]!.askedAt).toBeNull();
  });

  test('a press that frees the queue: the pinned row behind it is taken in and no question is sent for it', async () => {
    const a = await asker();
    await a.photo(10);
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 11);
    a.sent.length = 0;
    frontFailsFrom(a, 2);
    await silenced(() => a.press('cs:1:x'));
    expect(strategyButtons(a)).toEqual([]);
    expect(a.choices[1]!.answer).toBe('pinned');
  });
});

describe.each(['get', 'answer'] as const)('%s throws while a pinned row at the front is being claimed', (method) => {
  const breakIt = (a: Asker) => {
    const repo = a.repos.captureChoiceRepo as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const real = repo[method]!;
    repo[method] = async () => { throw new Error(`${method} failed`); };
    return () => { repo[method] = real; };
  };

  test('blocked is false and sends no strategy buttons for the pinned row', async () => {
    const a = await asker();
    await leftover(a);
    breakIt(a);
    await silenced(async () => expect(await a.handlers.blocked('777')).toBe(false));
    expect(a.sent).toEqual([]);
    expect(a.choices[0]).toMatchObject({ pinnedRunId: 1, answer: null, askedAt: null });
    expect(a.vision.calls).toBe(0);
  });

  test('a new photo gets no "queued" line and no question', async () => {
    const a = await asker();
    await leftover(a);
    breakIt(a);
    await silenced(() => a.photo(12));
    expect(a.sent).toEqual([]);
    expect(a.choices).toHaveLength(2);
  });

  test('once it works again the pinned row is taken in with its run, then the photo behind it is asked about', async () => {
    const a = await asker();
    await leftover(a);
    const restore = breakIt(a);
    await silenced(() => a.photo(12));
    restore();
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.choices[0]!.answer).toBe('pinned');
    expect(a.vision.calls).toBe(1);
    expect(a.pending).toHaveLength(3);
    expect(a.sent.at(-1)).toEqual({
      chatId: '777', text: QUESTION_EN,
      extra: { reply_markup: buildChoiceKeyboard('2', LABELS_EN), reply_parameters: { message_id: 12, allow_sending_without_reply: true } },
    });
  });
});

describe('advance with a pinned row that cannot be claimed', () => {
  test('a claim that returns false twice for the same pinned front row stops the loop: nothing is asked or read, the chat is not blocked', async () => {
    const a = await asker();
    const repo = a.repos.captureChoiceRepo;
    let tries = 0;
    repo.answer = async () => { tries++; return false; };
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 5);
    expect(tries).toBe(2);
    expect(a.sent).toEqual([]);
    expect(a.vision.calls).toBe(0);
    expect(a.choices[0]).toMatchObject({ pinnedRunId: 1, answer: null });
    tries = 0;
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(tries).toBe(2);
  });
});
