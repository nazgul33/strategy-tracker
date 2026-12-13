import { describe, expect, spyOn, test } from 'bun:test';
import { buildChoiceKeyboard, buildPendingKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import type { Asker } from './wire-capture-question-fixture';
import { LABELS_EN, MR_FAILED, QUESTION_EN, QUEUED_EN, VR_FAILED, asked, asker, hangs, silenced } from './wire-capture-question-fixture';

const READ_FAILED = 'Could not read the question. Press the button again, or send the screenshot again.';
const MR_REPLY_FAILED = 'The screenshot was taken in for Mean reversion, but the reply could not be sent. Check the pending fills in the web app.';
const MR_REPLY_NONE = 'The reply about this Mean reversion screenshot could not be sent. It added no new pending fills.';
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
  test('m: the first of three MR fill messages fails: fills 2 and 3 still arrive, then the fallback says it was taken in', async () => {
    const a = await asked();
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:m'));
    expect(a.pending).toHaveLength(3);
    expect(a.sent).toHaveLength(3);
    expect(a.sent[1]!.extra).toEqual({ reply_markup: buildPendingKeyboard(String(a.pending[2]!.id)) });
    expect(a.sent.at(-1)).toEqual({ chatId: '777', text: MR_REPLY_FAILED, extra: undefined });
    expect(a.sent.at(-1)!.text).not.toContain('Send the screenshot again');
  });

  test('the second of three MR fill messages fails: fills 1 and 3 still arrive, then the fallback', async () => {
    const a = await asked();
    a.fail.calls = 0;
    a.fail.only = [2];
    await silenced(() => a.press('cs:1:m'));
    expect(a.pending).toHaveLength(3);
    expect(a.sent).toHaveLength(3);
    expect(a.sent[0]!.text).toContain('$45.15');
    expect(a.sent[1]!.text).toContain('sell 2 sh @ $47.00');
    expect(a.sent[1]!.extra).toEqual({ reply_markup: buildPendingKeyboard(String(a.pending[2]!.id)) });
    expect(a.sent[2]!.text).toBe(MR_REPLY_FAILED);
  });

  test('every MR fill message failing still sends the fallback once', async () => {
    const a = await asked();
    a.fail.calls = 0;
    a.fail.only = [1, 2, 3];
    await silenced(() => a.press('cs:1:m'));
    expect(a.sent.map((m) => m.text)).toEqual([MR_REPLY_FAILED]);
  });

  test('a duplicate whose reply fails gets the none wording', async () => {
    const a = await asked();
    await a.press('cs:1:m');
    await a.photo();
    a.sent.length = 0;
    a.fail.next = 1;
    await silenced(() => a.press('cs:2:m'));
    expect(a.sent.map((m) => m.text)).toEqual([MR_REPLY_NONE]);
    expect(a.pending).toHaveLength(3);
  });

  test('a refusal whose reply fails gets the none wording, and a VR screenshot with waiting fills keeps the other', async () => {
    const none = await asked({ vr: false });
    none.runs.length = 0;
    none.fail.next = 1;
    await silenced(() => none.press('cs:1:m'));
    expect(none.sent.map((m) => m.text)).toEqual([MR_REPLY_NONE]);
    const some = await asked();
    some.fail.next = 1;
    await silenced(() => some.press('cs:1:v'));
    expect(some.sent.map((m) => m.text)).toEqual([VR_REPLY_FAILED]);
  });

  test('the none wording is in Korean for a Korean setup, with the placeholder filled', async () => {
    const a = await asked({ lang: 'ko' });
    await a.press('cs:1:m');
    await a.photo();
    a.sent.length = 0;
    a.fail.next = 1;
    await silenced(() => a.press('cs:2:m'));
    expect(a.sent[0]!.text).toBe(t('capture-choice-reply-failed-none', 'ko', { strategy: t('capture-choice-mr', 'ko') }));
    expect(a.sent[0]!.text).not.toContain('{');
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
      const several = '\nℹ️ Several buys came in this capture. Confirm them in the web app\'s Pending view and choose the bucket: Automatic adds a buy to the bucket bought the same day, or pick "Add to bucket N".';
      expect(a.sent.map((m) => m.text)).toEqual([
        `Booked TQQQ buy 3 sh @ $45.15 on 2026-11-10 — confirm?${several}`,
        `Booked TQQQ buy 3 sh @ $44.39 on 2026-11-10 — confirm?${several}`,
        'Booked TQQQ sell 2 sh @ $47.00 on 2026-11-10 — confirm?',
      ]);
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

  test('a failing sweep still takes a press in: it is logged and the answer is not affected', async () => {
    const a = await asked();
    a.repos.captureChoiceRepo.deleteOlderThan = async () => { throw new Error('db down'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.press('cs:1:v');
      expect(String(err.mock.calls.map((c) => c[0]))).toContain('expired screenshot sweep failed');
      expect(String(err.mock.calls.map((c) => c[0]))).not.toContain('reading the strategy question failed');
    } finally {
      err.mockRestore();
    }
    expect(a.sent.map((m) => m.text)).not.toContain(READ_FAILED);
    expect(a.vr.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'vr', image: { base64: '' } });
  });

  test('a row older than 24 h left by the failed sweep is expired, not claimed', async () => {
    const a = await asked();
    a.hours(25);
    a.repos.captureChoiceRepo.deleteOlderThan = async () => { throw new Error('db down'); };
    await silenced(() => a.press('cs:1:v'));
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-expired', 'en')]);
    expect(a.choices[0]).toMatchObject({ answer: null, image: { base64: PNG_B64 } });
    expect(a.vision.calls).toBe(0);
    expect(a.vr.pending).toHaveLength(0);
  });

  test('a claim cannot take an old row even when no sweep ran: the cutoff is in the claim', async () => {
    const a = await asked();
    a.hours(25);
    const cutoff = new Date(a.clock.now.getTime() - 24 * 3_600_000);
    expect(await a.repos.captureChoiceRepo.answer(1, 'mr', cutoff)).toBe(false);
    expect(await a.repos.captureChoiceRepo.answer(1, 'mr', new Date(cutoff.getTime() - 3_600_000))).toBe(true);
  });

});


describe('a claimed row nobody reads', () => {
  const strand = (a: Asker) => {
    const repo = a.repos.captureChoiceRepo;
    const real = repo.answer;
    // the claim committed and then the call threw: the owner sees the read-failed reply, and no read was queued
    repo.answer = async (...args: Parameters<typeof real>) => { await real(...args); throw new Error('answer committed then threw'); };
    return () => { repo.answer = real; };
  };

  test('a stranded claim with no read in flight is re-queued', async () => {
    const a = await asked();
    const restore = strand(a);
    await silenced(() => a.press('cs:1:v'));
    restore();
    expect(a.choices[0]).toMatchObject({ answer: 'vr', image: { base64: PNG_B64 } });
    expect(a.vision.calls).toBe(0);
    a.sent.length = 0;
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.choices[0]!.answer).toBeNull();
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    await a.press('cs:1:v');
    expect(a.vr.pending).toHaveLength(3);
  });

  test('pressing the button again after an answer that committed and then threw claims and reads the row', async () => {
    const a = await asked();
    const restore = strand(a);
    await silenced(() => a.press('cs:1:v'));
    restore();
    expect(a.choices[0]).toMatchObject({ answer: 'vr', image: { base64: PNG_B64 } });
    a.sent.length = 0;
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).not.toContain(t('capture-choice-answered', 'en'));
    expect(a.vr.pending).toHaveLength(3);
    expect(a.choices[0]).toMatchObject({ answer: 'vr', image: { base64: '' } });
  });

  test('a stranded claim is re-queued by the next photo too', async () => {
    const a = await asked();
    const restore = strand(a);
    await silenced(() => a.press('cs:1:v'));
    restore();
    a.sent.length = 0;
    await a.photo(2);
    expect(a.choices[0]!.answer).toBeNull();
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN]);
  });

  test('a finish that threw leaves the row claimed with its image; the next sweep asks again and a second take-in is a duplicate', async () => {
    const a = await asked();
    const repo = a.repos.captureChoiceRepo;
    const real = repo.finish;
    repo.finish = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:m'));
    repo.finish = real;
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: PNG_B64 } });
    expect(await a.handlers.blocked('777')).toBe(true);
    expect(a.choices[0]!.answer).toBeNull();
  });
});
