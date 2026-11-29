import { describe, expect, spyOn, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { QUESTION_EN, asker } from './wire-capture-question-fixture';

const expiredLine = (n: number) =>
  `Screenshots that expired before a strategy was chosen: ${n} (they are kept for 24 hours). Send them again.`;
const line = (chatId: string, n: number) => ({ chatId, text: expiredLine(n), extra: undefined });

describe('an expired screenshot is reported', () => {
  test('a message 25 hours after an unanswered question: one expiry line, the message is handled normally', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    a.hours(25);
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent).toEqual([line('777', 1)]);
    expect(a.sent[0]!.text).toBe(t('capture-expired', 'en', { n: 1 }));
    expect(a.choices).toHaveLength(0);
  });

  test('the line is Korean when lang is ko', async () => {
    const a = await asker({ lang: 'ko' });
    await a.photo(42);
    a.sent.length = 0;
    a.hours(25);
    await a.handlers.blocked('777');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'ko', { n: 1 })]);
    expect(a.sent[0]!.text).not.toBe(expiredLine(1));
  });

  test('three unanswered photos expire together: one line saying 3', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    await a.photo(12);
    a.sent.length = 0;
    a.hours(25);
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent).toEqual([line('777', 3)]);
  });

  test('answered, cancelled and taken-in photos are not counted', async () => {
    const a = await asker();
    await a.photo(10);
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 11);
    await a.photo(12);
    await a.press('cs:1:x');
    await a.press('cs:3:m');
    expect(a.choices.map((c) => c.answer)).toEqual(['cancel', 'pinned', 'mr']);
    a.sent.length = 0;
    a.hours(25);
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent).toEqual([]);
    expect(a.choices).toHaveLength(0);
  });

  test('the front expired but a later photo did not: the line, then the later photo is asked about and the chat stays blocked', async () => {
    const a = await asker();
    await a.photo(10);
    a.hours(10);
    await a.photo(11);
    a.sent.length = 0;
    a.hours(15);
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent.map((m) => m.text)).toEqual([expiredLine(1), QUESTION_EN]);
    expect(a.sent[1]!.extra).toMatchObject({ reply_parameters: { message_id: 11 } });
    expect(a.choices.map((c) => c.id)).toEqual([2]);
    expect(a.choices[0]!.askedAt).not.toBeNull();
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-first', 'en')]);
  });

  test('a queued pinned photo behind an expired question is taken in by the next message', async () => {
    const a = await asker();
    await a.photo(10);
    a.hours(10);
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', 11);
    expect(a.vision.calls).toBe(0);
    a.sent.length = 0;
    a.hours(15);
    expect(await a.handlers.blocked('777')).toBe(false);
    expect(a.sent[0]).toEqual(line('777', 1));
    expect(a.sent.map((m) => m.text)).not.toContain(QUESTION_EN);
    expect(a.vision.calls).toBe(1);
    expect(a.pending).toHaveLength(3);
    expect(a.choices.map((c) => c.answer)).toEqual(['pinned']);
  });

  test('a new photo after an expiry: the line, then its own question', async () => {
    const a = await asker();
    await a.photo(10);
    a.sent.length = 0;
    a.hours(25);
    await a.photo(11);
    expect(a.sent.map((m) => m.text)).toEqual([expiredLine(1), QUESTION_EN]);
    expect(a.sent[1]!.extra).toMatchObject({ reply_parameters: { message_id: 11 } });
    expect(a.choices).toHaveLength(1);
  });

  test('a button pressed after an expiry: the line, then the expired-question reply', async () => {
    const a = await asker();
    await a.photo(10);
    a.sent.length = 0;
    a.hours(25);
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual([expiredLine(1), t('capture-choice-expired', 'en')]);
    expect(a.vision.calls).toBe(0);
  });

  test('each chat is told its own count', async () => {
    const a = await asker();
    await a.photo(10);
    await a.photo(11);
    await a.photo(12, '888');
    a.sent.length = 0;
    a.hours(25);
    await a.handlers.blocked('999');
    expect(a.sent).toHaveLength(2);
    expect(a.sent.filter((m) => m.chatId === '777')).toEqual([line('777', 2)]);
    expect(a.sent.filter((m) => m.chatId === '888')).toEqual([line('888', 1)]);
  });

  test('reportExpired sends one line per chat and skips a chat with nothing unanswered', async () => {
    const a = await asker();
    await a.handlers.reportExpired([{ chatId: '777', unanswered: 4 }, { chatId: '888', unanswered: 0 }, { chatId: '999', unanswered: 1 }]);
    expect(a.sent).toEqual([line('777', 4), line('999', 1)]);
  });

  test('a report that cannot be sent is logged and the handler still finishes', async () => {
    const a = await asker();
    await a.photo(10);
    a.sent.length = 0;
    a.hours(25);
    a.fail.next = 1;
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.photo(11);
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0]![0])).toContain('reporting expired screenshots failed');
    } finally {
      err.mockRestore();
    }
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.choices).toHaveLength(1);
  });

  test('a report that cannot be sent does not stop the reports to the other chats, and reportExpired never throws', async () => {
    const a = await asker();
    a.fail.next = 1;
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.handlers.reportExpired([{ chatId: '777', unanswered: 1 }, { chatId: '888', unanswered: 2 }]);
    } finally {
      err.mockRestore();
    }
    expect(a.sent).toEqual([line('888', 2)]);
  });
});
