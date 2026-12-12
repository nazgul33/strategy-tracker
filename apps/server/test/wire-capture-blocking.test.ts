import { describe, expect, spyOn, test } from 'bun:test';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { LABELS_EN, QUESTION_EN, QUEUED_EN, asker, silenced } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';

const FIRST_EN = 'Choose a strategy for the screenshot first.';
const pinned = async (a: Asker, caption: string, messageId = 5, chatId = '777') => {
  await a.handlers.onPhoto(chatId, { base64: PNG_B64, mime: 'image/png' }, caption, messageId);
};

describe('blocked', () => {
  test('nothing parked: false, and nothing is sent', async () => {
    const a = await asker();
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent).toEqual([]);
  });

  test('a question is open: true, and it is repeated as a reply to the screenshot', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent).toEqual([{
      chatId: '777',
      text: FIRST_EN,
      extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN), reply_parameters: { message_id: 42, allow_sending_without_reply: true } },
    }]);
    expect(FIRST_EN).toBe(t('capture-choice-first', 'en'));
    expect(t('capture-choice-first', 'ko')).not.toBe(FIRST_EN);
  });

  test('without a message id the repeat has no reply_parameters', async () => {
    const a = await asker();
    await a.photo();
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent).toEqual([{ chatId: '777', text: FIRST_EN, extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN) } }]);
  });

  test('a question that could not be sent is sent by the next blocked message, with no second reminder', async () => {
    const a = await asker();
    a.fail.next = 1;
    await silenced(() => a.photo(42));
    expect(a.sent).toEqual([]);
    expect(a.choices[0]!.askedAt).toBeNull();
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.choices[0]!.askedAt).not.toBeNull();
  });

  test('answered or cancelled with nothing queued: false again', async () => {
    const a = await asker();
    await a.photo(42);
    await a.press('cs:1:x');
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent).toEqual([]);
  });

  test('with one more queued behind, answering keeps the chat blocked on the next question', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    await a.press('cs:1:x');
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent[0]!.extra).toMatchObject({ reply_markup: buildChoiceKeyboard('2', LABELS_EN) });
  });

  test('blocking is per chat', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    expect(await a.handlers.blocked('888')).toBe(false);
    expect(a.sent).toEqual([]);
  });

  test('a row older than 24 hours no longer blocks', async () => {
    const a = await asker();
    await a.photo(42);
    a.hours(25);
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'en', { n: 1 })]);
  });

  test('the database fails: false, the failure is logged, nothing is sent', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    a.repos.captureChoiceRepo.front = async () => { throw new Error('db down'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await a.handlers.blocked('777')).toBe(false);
      expect(err).toHaveBeenCalledTimes(1);
    } finally {
      err.mockRestore();
    }
    expect(a.sent).toEqual([]);
  });

  test('blocked holds the update when its reply fails', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    a.fail.next = 1;
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await a.handlers.blocked('777')).toBe(true);
      expect(String(err.mock.calls.map((c) => c[0]))).toContain('reply to the owner failed');
    } finally {
      err.mockRestore();
    }
    expect(a.sent).toEqual([]);
  });
});

describe('a pinned photo', () => {
  test('with nothing parked is parked, taken in at once, and finished', async () => {
    const a = await asker();
    await pinned(a, '#1');
    expect(a.vision.calls).toBe(1);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
    expect(a.pending).toHaveLength(3);
    expect(a.sent.map((m) => m.text)).not.toContain(QUEUED_EN);
  });

  test('behind an open question is queued and acknowledged, then taken in without a question at its turn', async () => {
    const a = await asker();
    await a.photo();
    a.sent.length = 0;
    await pinned(a, '#1');
    expect(a.sent.map((m) => m.text)).toEqual([QUEUED_EN]);
    expect(a.choices[1]).toMatchObject({ pinnedRunId: 1, answer: null, receivedOn: '2026-11-10' });
    expect(a.vision.calls).toBe(0);

    a.sent.length = 0;
    await a.press('cs:1:x');
    expect(a.sent.map((m) => m.text).slice(0, 2)).toEqual([t('capture-choice-cancelled', 'en'), expect.stringMatching(/^Booked TQQQ/)]);
    expect(a.sent.map((m) => m.text)).not.toContain(QUESTION_EN);
    expect(a.choices[1]!.answer).toBe('pinned');
    expect(a.vision.calls).toBe(1);
    expect(a.pending).toHaveLength(3);
    expect(await a.handlers.blocked('777')).toBe(false);
  });

  test('is taken in with the day it arrived, not the day it is taken in', async () => {
    const a = await asker();
    await a.photo();
    await pinned(a, '/capture 1');
    a.setToday('2026-11-12');
    a.hours(1);
    await a.press('cs:1:x');
    expect(a.pending.every((p) => p.filledOn === '2026-11-10')).toBe(true);
  });

  test('two pinned photos and one un-pinned behind them: both are taken in, then the question', async () => {
    const a = await asker();
    await a.photo(10);
    await pinned(a, '1', 11);
    await pinned(a, '#1', 12);
    await a.photo(13);
    a.sent.length = 0;
    await a.press('cs:1:x');
    expect(a.choices.map((c) => c.answer)).toEqual(['cancel', 'pinned', 'pinned', null]);
    expect(a.vision.calls).toBe(2);
    expect(a.sent.at(-1)).toEqual({
      chatId: '777', text: QUESTION_EN,
      extra: { reply_markup: buildChoiceKeyboard('4', LABELS_EN), reply_parameters: { message_id: 13, allow_sending_without_reply: true } },
    });
    expect(a.sent.filter((m) => m.text === QUESTION_EN)).toHaveLength(1);
  });

  test('a queued pinned photo for an unknown run gets the usual "No run with id" line and the queue moves on', async () => {
    const a = await asker();
    await a.photo(10);
    await pinned(a, '#99', 11);
    await a.photo(12);
    a.sent.length = 0;
    await a.press('cs:1:x');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-cancelled', 'en'), 'No run with id 99.', QUESTION_EN]);
    expect(a.choices.map((c) => c.answer)).toEqual(['cancel', 'pinned', null]);
    expect(a.vision.calls).toBe(0);
  });

  test('a queued pinned photo whose take-in fails is reported, and the queue moves on', async () => {
    const a = await asker();
    await a.photo(10);
    await pinned(a, '#1', 11);
    await a.photo(12);
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    a.sent.length = 0;
    await silenced(() => a.press('cs:1:x'));
    expect(a.sent.map((m) => m.text)).toHaveLength(3);
    expect(a.sent[1]!.text).toBe('Could not take in this screenshot for run #1. Send the screenshot again.');
    expect(a.sent.at(-1)!.text).toBe(QUESTION_EN);
    expect(a.choices[1]!.answer).toBe('pinned');
  });

  test('taken in at once and the take-in fails: the failure line is sent, the row is finished', async () => {
    const a = await asker();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await silenced(() => pinned(a, '#1'));
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-failed', 'en', { strategy: t('capture-run-label', 'en', { id: 1 }) })]);
    expect(a.sent[0]!.text).toBe('Could not take in this screenshot for run #1. Send the screenshot again.');
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
    expect(await a.handlers.blocked('777')).toBe(false);
  });

  test('taken in at once and a reply cannot be sent: the reply-failed line, not the failure line', async () => {
    const a = await asker();
    a.fail.next = 1;
    await silenced(() => pinned(a, '#1'));
    expect(a.pending).toHaveLength(3);
    expect(a.sent.map((m) => m.text).at(-1)).toBe(
      'The screenshot was taken in for run #1, but the reply could not be sent. Check the pending fills in the web app.',
    );
    expect(a.sent.map((m) => m.text)).not.toContain(t('capture-choice-failed', 'en', { strategy: t('capture-run-label', 'en', { id: 1 }) }));
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
  });

  test('parking fails behind an open question: one line, nothing queued', async () => {
    const a = await asker();
    await a.photo(10);
    a.sent.length = 0;
    a.repos.captureChoiceRepo.park = async () => { throw new Error('too large'); };
    await silenced(() => pinned(a, '#1'));
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-park-failed', 'en')]);
    expect(a.vision.calls).toBe(0);
  });

  test('another chat\'s open question does not queue it', async () => {
    const a = await asker();
    await a.photo(10, '888');
    await pinned(a, '#1');
    expect(a.vision.calls).toBe(1);
    expect(a.choices).toHaveLength(2);
    expect(a.choices[1]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
  });
});
