import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import type { CaptureChoiceRow } from '../src/domain/capture-choice';
import { PNG_B64 } from './wire-capture-fakes';
import { QUESTION_EN, asker, silenced } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';

const REQUEUED_EN = (n: number) => `A screenshot I was reading when the server stopped is back in the queue (${n}). I'll read it again, asking for its strategy first if it named no run.`;

// A row the server claimed (answered) and then stopped on, before the take-in finished: the answer is set and the image is still there.
const claimed = (id: number, over: Partial<CaptureChoiceRow> = {}): CaptureChoiceRow => ({
  id, chatId: '777', messageId: 40 + id, pinnedRunId: null, image: { base64: PNG_B64, mime: 'image/png' }, receivedOn: '2026-11-10',
  createdAt: '2026-11-10 15:00:00', askedAt: '2026-11-10 15:00:01', answer: 'mr', ...over,
});

const boot = async (a: Asker) => {
  const requeued = await a.repos.captureChoiceRepo.requeueUnfinished();
  await a.handlers.reportRequeued(requeued);
  return requeued;
};

describe('a photo parked across a crash', () => {
  test('boot re-queues the unfinished row, says so once, asks again as a reply to the photo, and a press then takes it in', async () => {
    const a = await asker();
    a.choices.push(claimed(1));
    expect(await boot(a)).toEqual([{ chatId: '777', count: 1 }]);
    expect(a.sent.map((m) => m.text)).toEqual([REQUEUED_EN(1), QUESTION_EN]);
    expect(a.sent[0]!.text).toBe(t('capture-requeued', 'en', { n: 1 }));
    expect(a.sent[1]!.extra).toMatchObject({ reply_parameters: { message_id: 41 } });
    expect(a.choices[0]).toMatchObject({ answer: null, askedAt: expect.any(String), image: { base64: PNG_B64 } });
    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: '' } });
  });

  test('a row that finished (image emptied) or was cancelled is not re-queued, and nothing is sent', async () => {
    const a = await asker();
    a.choices.push(claimed(1, { image: { base64: '', mime: 'image/png' } }), claimed(2, { answer: 'cancel', image: { base64: '', mime: 'image/png' } }));
    expect(await boot(a)).toEqual([]);
    expect(a.sent).toEqual([]);
    expect(a.choices.map((c) => c.answer)).toEqual(['mr', 'cancel']);
  });

  test('the count is per chat: one line per chat, then that chat\'s queue moves on', async () => {
    const a = await asker();
    a.choices.push(claimed(1), claimed(2), claimed(3, { chatId: '888' }));
    const requeued = await boot(a);
    expect([...requeued].sort((x, y) => x.chatId.localeCompare(y.chatId))).toEqual([{ chatId: '777', count: 2 }, { chatId: '888', count: 1 }]);
    expect(a.sent.filter((m) => m.chatId === '777').map((m) => m.text)).toEqual([REQUEUED_EN(2), QUESTION_EN]);
    expect(a.sent.filter((m) => m.chatId === '888').map((m) => m.text)).toEqual([REQUEUED_EN(1), QUESTION_EN]);
  });

  test('the line is Korean for a Korean setup', async () => {
    const a = await asker({ lang: 'ko' });
    a.choices.push(claimed(1));
    await boot(a);
    expect(a.sent[0]!.text).toBe(t('capture-requeued', 'ko', { n: 1 }));
    expect(a.sent[0]!.text).not.toBe(REQUEUED_EN(1));
    expect(a.sent[0]!.text).not.toContain('{');
  });

  test('a pinned row that was claimed is taken in again without a question', async () => {
    const a = await asker();
    a.choices.push(claimed(1, { pinnedRunId: 1, answer: 'pinned', askedAt: null }));
    await boot(a);
    expect(a.sent[0]!.text).toBe(REQUEUED_EN(1));
    expect(a.sent.map((m) => m.text)).not.toContain(QUESTION_EN);
    expect(a.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
  });

  test('a photo that had in fact finished is asked again and the second take-in is a duplicate: nothing is booked twice', async () => {
    const a = await asker();
    await a.photo();
    await a.press('cs:1:m');
    expect(a.pending).toHaveLength(3);
    a.choices.push(claimed(2));
    a.sent.length = 0;
    await boot(a);
    await a.press('cs:2:m');
    expect(a.pending).toHaveLength(3);
    expect(a.captures).toHaveLength(1);
  });

  test('a send that fails does not escape, and the other chats are still told', async () => {
    const a = await asker();
    a.choices.push(claimed(1), claimed(2, { chatId: '888' }));
    a.fail.next = 1;
    await silenced(() => boot(a));
    expect(a.sent.some((m) => m.chatId === '888' && m.text === REQUEUED_EN(1))).toBe(true);
  });
});
