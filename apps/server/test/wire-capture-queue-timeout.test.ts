import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { QUESTION_EN, QUEUED_EN, asker } from './wire-capture-question-fixture';

const TIMEOUT_EN = 'Vision took too long to answer — nothing was taken in. Send the screenshot again.';

const hangs = (async (_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
})) as unknown as typeof fetch;

const pinned = (a: Awaited<ReturnType<typeof asker>>, messageId: number) =>
  a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);

describe('a pinned photo whose read times out', () => {
  test('taken in at once: the time-out line, nothing taken in, nothing parked', async () => {
    const a = await asker({ fetchImpl: hangs, visionTimeoutMs: 20 });
    await pinned(a, 11);
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-vision-timeout', 'en')]);
    expect(a.sent[0]!.text).toBe(TIMEOUT_EN);
    expect(a.vision.calls).toBe(1);
    expect(a.captures).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
    expect(a.choices).toHaveLength(0);
  });

  test('queued behind an open question: at its turn the time-out line, nothing taken in, and the photo behind it is asked about', async () => {
    const a = await asker({ fetchImpl: hangs, visionTimeoutMs: 20 });
    await a.photo(10);
    await pinned(a, 11);
    await a.photo(12);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN, QUEUED_EN]);
    a.sent.length = 0;
    await a.press('cs:1:x');
    expect(a.vision.calls).toBe(1);
    expect(a.sent.map((m) => m.text)).toEqual(['Screenshot discarded.', TIMEOUT_EN, QUESTION_EN]);
    expect(a.sent[2]!.extra).toMatchObject({ reply_parameters: { message_id: 12 } });
    expect(a.captures).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
    expect(a.choices[0]).toMatchObject({ answer: 'cancel' });
    expect(a.choices[2]!.askedAt).not.toBeNull();
  });
});
