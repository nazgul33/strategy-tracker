import { describe, expect, spyOn, test } from 'bun:test';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { LABELS_EN, MR_FAILED, QUESTION_EN, QUEUED_EN, VR_FAILED, asked, asker, hangs, silenced } from './wire-capture-question-fixture';

const READ_FAILED = 'Could not read the question. Press the button again, or send the screenshot again.';
const MR_REPLY_FAILED = 'The screenshot was taken in for Mean reversion, but the reply could not be sent. Check the pending fills in the web app.';
const VR_REPLY_FAILED = 'The screenshot was taken in for VR, but the reply could not be sent. Check the pending fills in the web app.';

describe('a take-in that throws', () => {
  test('capture-choice-failed names the strategy, and the log has the side and the id, never the error text or the image', async () => {
    const a = await asked();
    a.repos.pendingRepo.insert = async () => { throw new Error(`insert into x values ('${PNG_B64}')`); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.press('cs:1:m');
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0]![0])).toContain('answering the strategy question failed');
      expect(JSON.stringify(err.mock.calls[0]![1])).toContain('"mr"');
      expect(a.sent.map((m) => m.text)).toEqual([MR_FAILED]);
      expect(JSON.stringify(a.sent)).not.toContain(PNG_B64);
    } finally {
      err.mockRestore();
    }
  });

  test('the same for VR', async () => {
    const a = await asked();
    a.repos.vrPendingRepo.insertCapture = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent.map((m) => m.text)).toEqual([VR_FAILED]);
    expect(a.vr.pending).toHaveLength(0);
  });

  test('a failed failure reply does not escape', async () => {
    const a = await asked();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    a.fail.next = Infinity;
    await silenced(() => a.press('cs:1:m'));
    expect(a.sent).toEqual([]);
  });
});

describe('a take-in that worked but whose reply failed', () => {
  test('m: the owner is told the screenshot was taken in, not to send it again', async () => {
    const a = await asked();
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:m'));
    expect(a.pending).toHaveLength(3);
    expect(a.sent).toEqual([{ chatId: '777', text: MR_REPLY_FAILED, extra: undefined }]);
    expect(a.sent[0]!.text).not.toContain('Send the screenshot again');
  });

  test('v: the same for VR', async () => {
    const a = await asked();
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:v'));
    expect(a.vr.pending).toHaveLength(3);
    expect(a.sent.map((m) => m.text)).toEqual([VR_REPLY_FAILED]);
  });

  test('the text is in Korean for a Korean setup, with the same placeholders filled', async () => {
    const a = await asked({ lang: 'ko' });
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent[0]!.text).toBe(t('capture-choice-reply-failed', 'ko', { strategy: t('capture-choice-vr', 'ko') }));
    expect(a.sent[0]!.text).not.toContain('{');
  });

  test('every send throwing: the screenshot is still taken in and nothing escapes', async () => {
    const a = await asked();
    a.fail.next = Infinity;
    await silenced(() => a.press('cs:1:m'));
    expect(a.pending).toHaveLength(3);
    expect(a.sent).toEqual([]);
  });
});

describe('a claimed row during its take-in', () => {
  const dayAgo = (a: Awaited<ReturnType<typeof asker>>) => new Date(a.clock.now.getTime() - 24 * 3_600_000);

  test('a claimed row keeps its image until the take-in finishes', async () => {
    const a = await asked();
    const real = a.vision.impl;
    const seen: unknown[] = [];
    a.vision.impl = (async (...args: Parameters<typeof fetch>) => {
      seen.push({ answer: a.choices[0]!.answer, image: a.choices[0]!.image.base64 });
      return real(...args);
    }) as typeof fetch;
    await a.press('cs:1:m');
    expect(seen).toEqual([{ answer: 'mr', image: PNG_B64 }]);
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: '' } });
  });

  test('a take-in that fails still empties the image: the owner was told to send it again', async () => {
    const a = await asked();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:m'));
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: '' } });
  });

  test('a finish that throws: the reply still goes out, the failure is logged and nothing escapes', async () => {
    const a = await asked();
    a.repos.captureChoiceRepo.finish = async () => { throw new Error('db-down'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.press('cs:1:m');
      expect(a.pending).toHaveLength(3);
      expect(a.sent.length).toBeGreaterThan(0);
      expect(a.sent.map((m) => m.text)).not.toContain(MR_FAILED);
      expect(String(err.mock.calls.map((c) => c[0]))).toContain('emptying a taken-in screenshot failed');
      expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: PNG_B64 } });
    } finally {
      err.mockRestore();
    }
  });

  test('a claimed but unfinished row counts as open', async () => {
    const a = await asked();
    const repo = a.repos.captureChoiceRepo;
    const real = a.vision.impl;
    const during: number[] = [];
    a.vision.impl = (async (...args: Parameters<typeof fetch>) => {
      during.push((await repo.listOpen(dayAgo(a))).length);
      return real(...args);
    }) as typeof fetch;
    expect((await repo.listOpen(dayAgo(a))).length).toBe(1);
    await a.press('cs:1:m');
    expect(during).toEqual([1]);
    expect((await repo.listOpen(dayAgo(a))).length).toBe(0);
  });

  test('a cancelled row is not open: Cancel empties the image at once', async () => {
    const a = await asked();
    await a.press('cs:1:x');
    expect((await a.repos.captureChoiceRepo.listOpen(dayAgo(a))).length).toBe(0);
    expect(a.choices[0]).toMatchObject({ answer: 'cancel', image: { base64: '' } });
  });
});

describe('a read that times out', () => {
  test('after an answer: the time-out line, and the next queued photo is asked about', async () => {
    const a = await asker({ fetchImpl: hangs, visionTimeoutMs: 20 });
    await a.photo(1);
    await a.photo(2);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN]);
    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-vision-timeout', 'en'), QUESTION_EN]);
    expect(a.sent[0]!.text).toBe('Vision took too long to answer — nothing was taken in. Send the screenshot again.');
    expect(a.sent[1]!.extra).toMatchObject({ reply_parameters: { message_id: 2 } });
    expect(a.captures).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
    expect(a.choices[0]).toMatchObject({ answer: 'mr' });
    expect(a.choices[1]!.askedAt).not.toBeNull();
  });
});

describe('the question read failing', () => {
  const flaky = <K extends 'get' | 'answer'>(a: Awaited<ReturnType<typeof asker>>, method: K) => {
    const repo = a.repos.captureChoiceRepo as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const real = repo[method]!;
    repo[method] = async () => { throw new Error(`${method} failed`); };
    return () => { repo[method] = real; };
  };

  for (const method of ['get', 'answer'] as const) {
    test(`${method} throwing: the owner gets the read-failed reply, nothing is taken in, and a later press works`, async () => {
      const a = await asked();
      const restore = flaky(a, method);
      await silenced(() => a.press('cs:1:v'));
      expect(a.sent).toEqual([{ chatId: '777', text: READ_FAILED, extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN) } }]);
      expect(a.vision.calls).toBe(0);
      expect(a.captures).toHaveLength(0);
      expect(a.choices[0]!.answer).toBeNull();
      restore();
      a.sent.length = 0;
      await a.press('cs:1:v');
      expect(a.vr.pending).toHaveLength(3);
    });
  }

  test('the read-failed reply is in Korean for a Korean setup', async () => {
    const a = await asked({ lang: 'ko' });
    flaky(a, 'get');
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-read-failed', 'ko')]);
  });

  test('after a failed read the question\'s buttons come back with the reply, and pressing one then takes the photo in', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    const restore = flaky(a, 'get');
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent).toEqual([{
      chatId: '777', text: READ_FAILED,
      extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN), reply_parameters: { message_id: 42, allow_sending_without_reply: true } },
    }]);
    restore();
    const keyboard = (a.sent[0]!.extra!.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
    a.sent.length = 0;
    await a.press(keyboard[0]![1]!.callback_data);
    expect(a.vr.pending).toHaveLength(3);
    expect(a.choices[0]!.answer).toBe('vr');
  });

  test('a failed read replies with the question\'s buttons', async () => {
    const a = await asked();
    flaky(a, 'get');
    const repo = a.repos.captureChoiceRepo;
    repo.front = async () => { throw new Error('front failed'); };
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent).toEqual([{ chatId: '777', text: READ_FAILED, extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN) } }]);
    expect(a.choices[0]!.answer).toBeNull();
  });

  test('when the front row is another one, the buttons are still built from the pressed id', async () => {
    const a = await asked();
    await a.photo();
    a.sent.length = 0;
    flaky(a, 'get');
    await silenced(() => a.press('cs:2:v'));
    expect(a.sent).toEqual([{ chatId: '777', text: READ_FAILED, extra: { reply_markup: buildChoiceKeyboard('2', LABELS_EN) } }]);
  });

  test('a failing read-failed send does not escape', async () => {
    const a = await asked();
    flaky(a, 'get');
    a.fail.next = Infinity;
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent).toEqual([]);
  });

  test('a failing sweep on a press: the read-failed line, the row still unanswered with its image, nothing routed', async () => {
    const a = await asked();
    a.repos.captureChoiceRepo.deleteOlderThan = async () => { throw new Error('db down'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.press('cs:1:v');
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0]![0])).toContain('reading the strategy question failed');
    } finally {
      err.mockRestore();
    }
    expect(a.sent).toEqual([{ chatId: '777', text: READ_FAILED, extra: { reply_markup: buildChoiceKeyboard('1', LABELS_EN) } }]);
    expect(a.choices[0]).toMatchObject({ answer: null, image: { base64: PNG_B64, mime: 'image/png' } });
    expect(a.vision.calls).toBe(0);
    expect(a.captures).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
  });

});
