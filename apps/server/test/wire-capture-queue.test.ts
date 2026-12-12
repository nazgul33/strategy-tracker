import { describe, expect, spyOn, test } from 'bun:test';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { LABELS_EN, QUESTION_EN, asker, silenced } from './wire-capture-question-fixture';

describe('asking', () => {
  test('an un-pinned photo is parked unread and asked about as a reply to it', async () => {
    const a = await asker();
    await a.photo(42);
    expect(a.sent).toEqual([{
      chatId: '777',
      text: QUESTION_EN,
      extra: {
        reply_markup: buildChoiceKeyboard('1', LABELS_EN),
        reply_parameters: { message_id: 42, allow_sending_without_reply: true },
      },
    }]);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({
      chatId: '777', messageId: 42, pinnedRunId: null, receivedOn: '2026-11-10', answer: null, image: { base64: PNG_B64, mime: 'image/png' },
    });
    expect(a.choices[0]!.askedAt).not.toBeNull();
    expect(a.vision.calls).toBe(0);
    expect(a.captures).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
  });

  test('the question carries four buttons in two rows, labelled in English and in Korean', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const a = await asker({ lang });
      await a.photo();
      const rows = (a.sent[0]!.extra!.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
      expect(rows.map((r) => r.map((b) => [b.text, b.callback_data]))).toEqual([
        [[t('capture-choice-mr', lang), 'cs:1:m'], [t('capture-choice-vr', lang), 'cs:1:v'], [t('capture-choice-ib', lang), 'cs:1:i']],
        [[t('capture-choice-cancel', lang), 'cs:1:x']],
      ]);
    }
    const en = await asker();
    await en.photo();
    expect((en.sent[0]!.extra!.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.flat().map((b) => b.text)).toEqual(Object.values(LABELS_EN));
  });

  test('without a message id the question has no reply_parameters', async () => {
    const a = await asker();
    await a.photo();
    expect(a.sent).toEqual([{ chatId: '777', text: QUESTION_EN, extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN) } }]);
    expect(a.choices[0]!.messageId).toBeNull();
  });

  test('the question and its labels are Korean when lang is ko', async () => {
    const a = await asker({ lang: 'ko' });
    await a.photo(42);
    expect(a.sent[0]!.text).toBe(t('capture-choice-question', 'ko'));
    expect(a.sent[0]!.extra).toEqual({
      reply_markup: buildChoiceKeyboard('1', {
        mr: t('capture-choice-mr', 'ko'), vr: t('capture-choice-vr', 'ko'), ib: t('capture-choice-ib', 'ko'), cancel: t('capture-choice-cancel', 'ko'),
      }),
      reply_parameters: { message_id: 42, allow_sending_without_reply: true },
    });
    expect(t('capture-choice-question', 'ko')).not.toBe(QUESTION_EN);
    expect(t('capture-choice-cancel', 'ko')).not.toBe(LABELS_EN.cancel);
  });

  test('a caption that is not a run id is an un-pinned photo and gets the question', async () => {
    const a = await asker();
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, 'TQQQ 12/25', 5);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.vision.calls).toBe(0);
  });

  test('a pinned photo is parked and taken in at once with no question', async () => {
    const a = await asker();
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 5);
    expect(a.vision.calls).toBe(1);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
    expect(a.sent.map((m) => m.text)).not.toContain(QUESTION_EN);
    expect(a.pending).toHaveLength(3);
  });

  test('parking fails: one line, nothing asked', async () => {
    const a = await asker();
    a.repos.captureChoiceRepo.park = async () => { throw new Error('Got a packet bigger than max_allowed_packet'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.photo(42);
      expect(a.sent).toEqual([{ chatId: '777', text: t('capture-choice-park-failed', 'en'), extra: undefined }]);
      expect(a.sent[0]!.text).toBe('Could not save this screenshot. Send it from the web app instead.');
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0]![0])).toContain('parking the screenshot failed');
      expect(JSON.stringify(err.mock.calls)).not.toContain(PNG_B64);
    } finally {
      err.mockRestore();
    }
    expect(a.vision.calls).toBe(0);
    expect(a.captures).toHaveLength(0);
  });

  test('parking fails and the reply cannot be sent either: nothing escapes', async () => {
    const a = await asker();
    a.repos.captureChoiceRepo.park = async () => { throw new Error('too large'); };
    a.fail.next = Infinity;
    await silenced(() => a.photo());
    expect(a.sent).toEqual([]);
    expect(a.captures).toHaveLength(0);
  });

  test('a failing cleanup of old screenshots does not cost the owner the question', async () => {
    const a = await asker();
    a.repos.captureChoiceRepo.deleteOlderThan = async () => { throw new Error('db down'); };
    await silenced(() => a.photo());
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.choices).toHaveLength(1);
  });

  test('asking deletes screenshots older than 24 hours', async () => {
    const a = await asker();
    await a.photo();
    a.hours(25);
    await a.photo();
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]!.createdAt).toBe('2026-11-11 16:00:00');
  });
});

describe('the parked-question reminder', () => {
  test('remindParked sends an un-asked question with its buttons and marks it asked', async () => {
    const a = await asker({ chats: ['777'] });
    await a.repos.captureChoiceRepo.park({ chatId: '777', messageId: 42, pinnedRunId: null, image: { base64: PNG_B64, mime: 'image/png' }, receivedOn: '2026-11-10' });
    expect(a.choices[0]!.askedAt).toBeNull();
    await a.handlers.remindParked();
    expect(a.sent).toEqual([{
      chatId: '777',
      text: QUESTION_EN,
      extra: {
        reply_markup: buildChoiceKeyboard('1', LABELS_EN),
        reply_parameters: { message_id: 42, allow_sending_without_reply: true },
      },
    }]);
    expect(a.choices[0]!.askedAt).not.toBeNull();
  });

  test('remindParked re-sends the open question with its buttons when it was asked already', async () => {
    const a = await asker({ chats: ['777'] });
    await a.photo(42);
    a.sent.length = 0;
    await a.handlers.remindParked();
    expect(a.sent).toEqual([{
      chatId: '777',
      text: t('capture-choice-first', 'en'),
      extra: {
        reply_markup: buildChoiceKeyboard('1', LABELS_EN),
        reply_parameters: { message_id: 42, allow_sending_without_reply: true },
      },
    }]);
  });

  test('remindParked says nothing when no question is open, and a send that fails does not throw', async () => {
    const a = await asker({ chats: ['777', '888'] });
    await a.handlers.remindParked();
    expect(a.sent).toEqual([]);
    await a.photo(42, '888');
    a.sent.length = 0;
    a.fail.next = Infinity;
    await silenced(() => a.handlers.remindParked());
    expect(a.sent).toEqual([]);
  });
});

describe('askUnasked', () => {
  const parkBy = (a: Awaited<ReturnType<typeof asker>>, chatId: string, pinnedRunId: number | null, messageId = 42) =>
    a.repos.captureChoiceRepo.park({ chatId, messageId, pinnedRunId, image: { base64: PNG_B64, mime: 'image/png' }, receivedOn: '2026-11-10' });

  test('a question whose send failed is asked, with its buttons, and marked asked', async () => {
    const a = await asker({ chats: ['777'] });
    a.fail.next = 1;
    await silenced(() => a.photo(42));
    expect(a.sent).toEqual([]);
    expect(a.choices[0]!.askedAt).toBeNull();
    await a.handlers.askUnasked();
    expect(a.sent).toEqual([{
      chatId: '777',
      text: QUESTION_EN,
      extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN), reply_parameters: { message_id: 42, allow_sending_without_reply: true } },
    }]);
    expect(a.choices[0]!.askedAt).not.toBeNull();
  });

  test('an asked question and an empty chat get nothing, and an asked one is not repeated', async () => {
    const a = await asker({ chats: ['777', '888'] });
    await a.photo(42);
    a.sent.length = 0;
    await a.handlers.askUnasked();
    expect(a.sent).toEqual([]);
  });

  test('a pinned row at the front is never claimed or read, and nothing is asked behind it', async () => {
    const a = await asker({ chats: ['777'] });
    await parkBy(a, '777', 1);
    await parkBy(a, '777', null);
    await a.handlers.askUnasked();
    expect(a.sent).toEqual([]);
    expect(a.vision.calls).toBe(0);
    expect(a.choices.map((c) => c.answer)).toEqual([null, null]);
  });

  test('a failing send for one chat does not stop the next chat', async () => {
    const a = await asker({ chats: ['777', '888'] });
    await parkBy(a, '777', null, 1);
    await parkBy(a, '888', null, 2);
    a.fail.next = 1;
    await silenced(() => a.handlers.askUnasked());
    expect(a.sent.map((m) => m.chatId)).toEqual(['888']);
    expect(a.choices.map((c) => c.askedAt === null)).toEqual([true, false]);
  });

  test('a front row older than 24 hours is not asked', async () => {
    const a = await asker({ chats: ['777'] });
    await parkBy(a, '777', null);
    a.hours(25);
    await a.handlers.askUnasked();
    expect(a.sent).toEqual([]);
  });
});
