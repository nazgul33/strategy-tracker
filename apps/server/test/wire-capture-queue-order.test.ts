import { describe, expect, spyOn, test } from 'bun:test';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import { vrCaptureMessage } from '../src/wire/vr-capture-message';
import { LABELS_EN, QUESTION_EN, QUEUED_EN, WAIT3, asker, silenced } from './wire-capture-question-fixture';

const keyboardOf = (m: { extra?: Record<string, unknown> }) => (m.extra as { reply_markup: unknown }).reply_markup;

describe('the queue', () => {
  test('three photos in a row: one question, two "queued" lines; each answer brings the next question, in arrival order', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    await a.photo(12);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN, QUEUED_EN]);
    expect(QUEUED_EN).toBe(t('capture-queued', 'en'));
    expect(a.sent.slice(1).map((m) => m.extra)).toEqual([undefined, undefined]);
    expect(a.choices.map((c) => c.askedAt !== null)).toEqual([true, false, false]);

    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.sent).toHaveLength(4);
    for (const m of a.sent.slice(0, 3)) expect(m.text).toStartWith('Booked TQQQ');
    expect(a.sent.at(-1)).toEqual({
      chatId: '777', text: QUESTION_EN,
      extra: { reply_markup: buildChoiceKeyboard('2', LABELS_EN), reply_parameters: { message_id: 11, allow_sending_without_reply: true } },
    });
    expect(a.pending).toHaveLength(3);

    a.sent.length = 0;
    await a.press('cs:2:x');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-cancelled', 'en'), QUESTION_EN]);
    expect(keyboardOf(a.sent[1]!)).toEqual(buildChoiceKeyboard('3', LABELS_EN));

    a.sent.length = 0;
    await a.press('cs:3:v');
    expect(a.sent.map((m) => m.text)).toEqual([vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome: WAIT3 }, 'en')]);
    expect(a.choices.map((c) => c.answer)).toEqual(['mr', 'cancel', 'vr']);
  });

  test('photos arriving together are asked about one at a time', async () => {
    const a = await asker();
    await Promise.all([a.photo(10), a.photo(11), a.photo(12)]);
    expect(a.sent.filter((m) => m.text === QUESTION_EN)).toHaveLength(1);
    expect(a.sent.filter((m) => m.text === QUEUED_EN)).toHaveLength(2);
    expect(keyboardOf(a.sent.find((m) => m.text === QUESTION_EN)!)).toEqual(buildChoiceKeyboard('1', LABELS_EN));
  });

  test('the next question is sent after the previous answer\'s replies', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    a.sent.length = 0;
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).toEqual([vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome: WAIT3 }, 'en'), QUESTION_EN]);
  });

  test('the next photo is still asked about when the answer before it failed', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    a.sent.length = 0;
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:m'));
    expect(a.sent.map((m) => m.text)).toEqual(['Could not take in this screenshot for Mean reversion. Send the screenshot again.', QUESTION_EN]);
    expect(keyboardOf(a.sent[1]!)).toEqual(buildChoiceKeyboard('2', LABELS_EN));
  });

  test('a cancelled photo and an expired press also bring the next question', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    a.sent.length = 0;
    await a.press('cs:99:v');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-expired', 'en')]);
    await a.press('cs:1:x');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-expired', 'en'), t('capture-choice-cancelled', 'en'), QUESTION_EN]);
  });

  test('a question that could not be sent stays un-asked, with no queued line, and is sent when the next photo arrives', async () => {
    const a = await asker();
    a.fail.next = 1;
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.photo(10);
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0]![0])).toContain('asking the strategy question failed');
    } finally {
      err.mockRestore();
    }
    expect(a.sent).toEqual([]);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]!.askedAt).toBeNull();
    await a.photo(11);
    // the first photo is asked about now; the second really is behind it
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN]);
    expect(keyboardOf(a.sent[0]!)).toEqual(buildChoiceKeyboard('1', LABELS_EN));
    expect(a.sent[0]!.extra).toMatchObject({ reply_parameters: { message_id: 10 } });
    expect(a.choices.map((c) => c.askedAt !== null)).toEqual([true, false]);
  });

  test('another chat\'s photo is asked about at once', async () => {
    const a = await asker();
    await a.photo(10);
    a.sent.length = 0;
    await a.photo(20, '888');
    expect(a.sent.map((m) => [m.chatId, m.text])).toEqual([['888', QUESTION_EN]]);
    expect(keyboardOf(a.sent[0]!)).toEqual(buildChoiceKeyboard('2', LABELS_EN));
    await a.press('cs:1:m');
    expect(a.choices.map((c) => [c.chatId, c.answer])).toEqual([['777', 'mr'], ['888', null]]);
  });

  test('a photo that expired while queued is skipped', async () => {
    const a = await asker();
    await a.photo(10);
    a.hours(23);
    await a.photo(11);
    a.hours(2);
    a.sent.length = 0;
    // the first photo is 25 hours old, the second 2 hours
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'en', { n: 1 }), t('capture-choice-expired', 'en'), QUESTION_EN]);
    expect(keyboardOf(a.sent[2]!)).toEqual(buildChoiceKeyboard('2', LABELS_EN));
  });
});
