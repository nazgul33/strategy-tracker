import { describe, expect, spyOn, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { sha256 } from '../src/domain/booking';
import { runBootSweeps } from '../src/wire/boot-sweeps';
import { vrCaptureMessage } from '../src/wire/vr-capture-message';
import { DATE_NOTICE_EN, PNG_B64 } from './wire-capture-fakes';
import { THREE, WAIT3, asked, asker } from './wire-capture-question-fixture';

describe('answering', () => {
  test('Mean reversion routes with strategy mr: the MR run\'s usual messages', async () => {
    const a = await asked();
    await a.press('cs:1:m');
    // the same photo, pinned to the MR run, in a setup that has no VR run at all
    const b = await asker({ vr: false });
    await b.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1');
    expect(a.sent.length).toBeGreaterThan(0);
    expect(a.sent).toEqual(b.sent);
    expect(a.pending).toEqual(b.pending);
    expect(a.pending).toHaveLength(3);
    expect(a.captures).toEqual(b.captures);
    expect(a.vr.pending).toHaveLength(0);
    expect(a.choices[0]!.answer).toBe('mr');
  });

  test('VR routes with strategy vr: the VR waiting message', async () => {
    const a = await asked();
    await a.press('cs:1:v');
    expect(a.vr.pending).toHaveLength(3);
    expect(a.vr.pending.map((p) => p.fee)).toEqual([5, null, null]);
    for (const p of a.vr.pending) expect(p).toMatchObject({ runId: 100001, dateRead: true, dupPrice: null, status: 'pending' });
    expect(a.sent).toEqual([{ chatId: '777', text: vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome: WAIT3 }, 'en'), extra: undefined }]);
    expect(a.pending).toHaveLength(0);
    expect(a.captures.map((c) => c.runId)).toEqual([100001]);
    expect(a.choices[0]!.answer).toBe('vr');
  });

  test('a ticker both strategies trade goes to the chosen side only', async () => {
    const mr = await asked();
    await mr.press('cs:1:m');
    expect(mr.captures.map((c) => c.runId)).toEqual([1]);
    expect(mr.vr.pending).toHaveLength(0);
    const vr = await asked();
    await vr.press('cs:1:v');
    expect(vr.captures.map((c) => c.runId)).toEqual([100001]);
    expect(vr.pending).toHaveLength(0);
  });

  test('no run of the chosen strategy: the reply names the strategy', async () => {
    const a = await asked({ vrTicker: 'SOXL' });
    await a.press('cs:1:v');
    expect(a.sent).toEqual([{ chatId: '777', text: 'No active VR run for TQQQ — use /capture <runId> to pick one.', extra: undefined }]);
    expect(a.captures).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
  });

  test('several runs of the chosen strategy: the reply names the strategy', async () => {
    const a = await asked();
    a.runs.push({ ...a.runs[0]!, id: 2 });
    await a.press('cs:1:m');
    expect(a.sent).toEqual([{ chatId: '777', text: 'Multiple active Mean reversion runs for TQQQ — use /capture <runId>.', extra: undefined }]);
    expect(a.pending).toHaveLength(0);
  });

  test('the no-run reply is in Korean for a Korean setup, with the strategy filled in', async () => {
    const a = await asked({ lang: 'ko', vrTicker: 'SOXL' });
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-no-run', 'ko', { ticker: 'TQQQ', strategy: t('capture-choice-vr', 'ko') })]);
    expect(a.sent[0]!.text).not.toContain('{');
  });

  test('a date missing from the screenshot is the day the photo arrived, not the day of the answer', async () => {
    const a = await asked({ fills: THREE.map(({ date: _d, ...f }) => f) });
    a.setToday('2026-11-11');
    a.hours(2);
    await a.press('cs:1:m');
    expect(a.pending).toHaveLength(3);
    for (const p of a.pending) expect(p).toMatchObject({ filledOn: '2026-11-10', detectedFilledOn: null });
    expect(a.sent.some((m) => m.text.includes(DATE_NOTICE_EN))).toBe(true);
    const v = await asked({ fills: THREE.map(({ date: _d, ...f }) => f) });
    v.setToday('2026-11-11');
    v.hours(2);
    await v.press('cs:1:v');
    for (const p of v.vr.pending) expect(p).toMatchObject({ filledOn: '2026-11-10', dateRead: false });
    expect(v.vr.pending).toHaveLength(3);
  });

  test('Cancel discards: one line, the vision endpoint is never called, the image is emptied', async () => {
    const a = await asked();
    await a.press('cs:1:x');
    expect(a.sent).toEqual([{ chatId: '777', text: t('capture-choice-cancelled', 'en'), extra: undefined }]);
    expect(a.sent[0]!.text).toBe('Screenshot discarded.');
    expect(a.vision.calls).toBe(0);
    expect(a.captures).toHaveLength(0);
    expect(a.choices[0]).toMatchObject({ answer: 'cancel', image: { base64: '', mime: 'image/png' } });
  });

  test('the taken-in screenshot is the whole image, and the parked row keeps none of it', async () => {
    const full = await sha256(new TextEncoder().encode(PNG_B64));
    for (const [data, answer, runId] of [['cs:1:v', 'vr', 100001], ['cs:1:m', 'mr', 1]] as const) {
      const a = await asked();
      await a.press(data);
      expect(a.captures.map((c) => [c.runId, c.imageHash])).toEqual([[runId, full]]);
      expect(a.choices[0]).toMatchObject({ answer, chatId: '777', receivedOn: '2026-11-10', image: { base64: '', mime: 'image/png' } });
    }
  });

  test('the same screenshot sent again for VR is reported as taken in already', async () => {
    const a = await asked();
    await a.press('cs:1:v');
    a.sent.length = 0;
    await a.photo();
    await a.press('cs:2:v');
    expect(a.sent.at(-1)!.text).toBe(vrCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome: 'duplicate' }, 'en'));
    expect(a.vr.pending).toHaveLength(3);
  });

  test('a failed vision read is reported as today and the photo must be sent again', async () => {
    const a = await asked();
    a.vision.impl = (async () => ({ ok: false, status: 500, text: async () => 'upstream error' })) as unknown as typeof fetch;
    await a.press('cs:1:m');
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.text.startsWith(t('capture-bad-extract-http', 'en'))).toBe(true);
    expect(a.notifications).toEqual([{ runId: null, chatId: '777', text: a.sent[0]!.text }]);
    expect(a.captures).toHaveLength(0);
    expect(a.choices[0]).toMatchObject({ answer: 'mr', image: { base64: '' } });
    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-answered', 'en')]);
  });
});

describe('one answer per photo', () => {
  test('the already-answered text tells the owner to send the screenshot again when no reply followed', () => {
    expect(t('capture-choice-answered', 'en')).toBe(
      'This question was already answered — nothing more was taken in. If no reply followed your first answer, send the screenshot again.',
    );
  });

  test('a second press, and two presses racing, are carried out once', async () => {
    const a = await asked();
    await a.press('cs:1:v');
    a.sent.length = 0;
    await a.press('cs:1:v');
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-answered', 'en'), t('capture-choice-answered', 'en')]);
    expect(a.vr.pending).toHaveLength(3);
    expect(a.pending).toHaveLength(0);
    expect(a.choices[0]!.answer).toBe('vr');

    const b = await asked();
    await Promise.all([b.press('cs:1:v'), b.press('cs:1:m')]);
    expect(b.vr.pending.length > 0).not.toBe(b.pending.length > 0);
    expect(b.sent.filter((m) => m.text === t('capture-choice-answered', 'en'))).toHaveLength(1);
    expect(b.captures).toHaveLength(1);
  });

  test('when the carry-out failed the photo stays answered, so a second press books nothing', async () => {
    const a = await asked();
    const real = a.repos.pendingRepo.insert;
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    const err = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await a.press('cs:1:m');
    } finally {
      err.mockRestore();
    }
    a.repos.pendingRepo.insert = real;
    a.sent.length = 0;
    await a.press('cs:1:m');
    expect(a.sent).toEqual([{ chatId: '777', text: t('capture-choice-answered', 'en'), extra: undefined }]);
    expect(a.pending).toHaveLength(0);
    expect(a.choices[0]!.answer).toBe('mr');
  });
});

describe('photos that expire', () => {
  test('an expired question, an unknown id, and an old cs:<id>:b press get the expired reply', async () => {
    const a = await asked();
    await a.press('cs:99:v');
    await a.press('cs:1:b');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-expired', 'en'), t('capture-choice-expired', 'en')]);
    expect(a.choices[0]!.answer).toBeNull();
    a.sent.length = 0;
    a.hours(25);
    await a.press('cs:1:m');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'en', { n: 1 }), t('capture-choice-expired', 'en')]);
    expect(a.vision.calls).toBe(0);
    expect(a.captures).toHaveLength(0);
    expect(a.choices).toHaveLength(0);
  });

  test('a photo 23 hours old still works', async () => {
    const a = await asked();
    a.hours(23);
    await a.press('cs:1:v');
    expect(a.vr.pending).toHaveLength(3);
  });

  test('the expired text is in Korean for a Korean setup', async () => {
    const a = await asked({ lang: 'ko' });
    a.hours(25);
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'ko', { n: 1 }), t('capture-choice-expired', 'ko')]);
  });

  test('the boot sweep deletes photos older than 24 hours, answered or not', async () => {
    const a = await asker();
    await a.photo();
    await a.press('cs:1:v');
    await a.photo();
    expect(a.choices.length).toBeGreaterThan(0);
    a.hours(25);
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runBootSweeps({
        simRepo: { sweepDrafts: async () => 0 },
        captureImageRepo: { sweepOrphans: async () => [] },
        visionReviewRepo: { listUnfrozenKept: async () => [], insertIgnore: async () => {} },
        captureChoiceRepo: a.repos.captureChoiceRepo,
        ibDayLogRepo: { sweepPendingDelivery: async () => 0 },
      }, a.clock.now);
    } finally {
      log.mockRestore();
    }
    expect(a.choices).toHaveLength(0);
  });
});

describe('data that is not an answer', () => {
  for (const data of ['cs:x:v', 'cs:5:z', 'cs:5', 'cs:1:v ', 'cs:01:v', 'cs:1:V', 'cs::v', 'cs:1:m:x']) {
    test(`${JSON.stringify(data)} is ignored`, async () => {
      const a = await asked();
      await a.press(data);
      expect(a.sent).toEqual([]);
      expect(a.pending).toHaveLength(0);
      expect(a.vr.pending).toHaveLength(0);
      expect(a.choices[0]!.answer).toBeNull();
    });
  }
});
