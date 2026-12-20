import { describe, expect, test } from 'bun:test';
import { PNG_B64 } from './wire-capture-fakes';
import { MR_FAILED, asker, silenced } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';

const THREAD = (id: number) => ({ reply_parameters: { message_id: id, allow_sending_without_reply: true } });
const MR_REPLY_FAILED = 'The screenshot was taken in for Mean reversion, but the reply could not be sent. Check the pending fills in the web app.';
const pinned = (a: Asker, messageId?: number) => a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);
async function answered(a: Asker, messageId: number): Promise<void> {
  await a.photo(messageId);
  a.sent.length = 0;
  await a.press('cs:1:m');
}

describe('a screenshot read replies to its photo', () => {
  test('every outcome message of a pinned photo replies to it, and the fill messages keep their buttons', async () => {
    const a = await asker();
    await pinned(a, 11);
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
    expect(a.sent.length).toBeGreaterThan(0);
    for (const m of a.sent) expect(m.extra).toMatchObject(THREAD(11));
    expect(a.sent.some((m) => m.extra?.reply_markup !== undefined)).toBe(true);
  });

  test('the replies to a strategy answer reply to the photo the question was about', async () => {
    const a = await asker();
    await answered(a, 42);
    expect(a.pending).toHaveLength(3);
    expect(a.sent.length).toBeGreaterThan(0);
    for (const m of a.sent) expect(m.extra).toMatchObject(THREAD(42));
  });

  test('a failed read: the notice replies to the photo and is recorded once, for the asking chat', async () => {
    const a = await asker({ fills: [] });
    await pinned(a, 11);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.extra).toEqual(THREAD(11));
    expect(a.notifications).toEqual([{ runId: null, chatId: '777', text: a.sent[0]!.text }]);
  });

  test('a take-in that throws: the failure line replies to the photo', async () => {
    const a = await asker();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await silenced(() => answered(a, 42));
    expect(a.sent).toEqual([{ chatId: '777', text: MR_FAILED, extra: THREAD(42) }]);
  });

  test('a reply that cannot be sent: the fallback line replies to the photo', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:m'));
    expect(a.sent.at(-1)).toEqual({ chatId: '777', text: MR_REPLY_FAILED, extra: THREAD(42) });
  });
});

describe('a row with no message id is answered as before', () => {
  test('no reply_parameters on any message; a fill message carries its buttons alone', async () => {
    const a = await asker();
    await pinned(a);
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
    for (const m of a.sent) expect(m.extra === undefined || Object.keys(m.extra).join() === 'reply_markup').toBe(true);
  });

  test('the failure notice is sent in its plain form', async () => {
    const a = await asker({ fills: [] });
    await pinned(a);
    expect(a.sent).toEqual([{ chatId: '777', text: a.notifications[0]!.text, extra: undefined }]);
  });
});
