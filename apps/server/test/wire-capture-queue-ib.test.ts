import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { PNG_B64 } from './wire-capture-fakes';
import { IB_FAILED, QUESTION_EN, THREE, asked, asker, silenced } from './wire-capture-question-fixture';

const IB_REPLY_FAILED = 'The screenshot was taken in for IB, but the reply could not be sent. Check the pending fills in the web app.';

describe('the IB answer to the strategy question', () => {
  test('cs:<id>:i takes the photo in for ib: the answer is stored, only the IB run gets rows, the reply is the IB line', async () => {
    const a = await asked({ ib: true });
    const ibId = a.ib.runs[0]!.id;
    await a.press('cs:1:i');
    expect(a.choices[0]).toMatchObject({ answer: 'ib', image: { base64: '' } });
    expect(a.ib.pending).toHaveLength(3);
    for (const p of a.ib.pending) expect(p).toMatchObject({ runId: ibId, status: 'pending' });
    expect(a.captures.map((c) => c.runId)).toEqual([ibId]);
    expect(a.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.text.startsWith(`IB run #${ibId} TQQQ: fills waiting: 3.`)).toBe(true);
  });

  test('the same photo pinned to the IB run gets the same reply: ib is routed with { pinnedRunId: null, strategy: "ib" }', async () => {
    const a = await asked({ ib: true });
    await a.press('cs:1:i');
    const b = await asker({ ib: true, vr: false });
    await b.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${b.ib.runs[0]!.id}`);
    expect(a.sent).toEqual(b.sent);
    expect(a.ib.pending.map(({ id: _i, ...p }) => p)).toEqual(b.ib.pending.map(({ id: _i, ...p }) => p));
  });

  test('a ticker that MR, VR and IB all trade goes to the IB run only', async () => {
    const a = await asked({ ib: true });
    expect(a.runs).toHaveLength(1);
    expect(a.vr.runs).toHaveLength(1);
    expect(a.ib.runs).toHaveLength(1);
    expect([a.runs[0]!.ticker, a.vr.runs[0]!.ticker, a.ib.runs[0]!.ticker]).toEqual(['TQQQ', 'TQQQ', 'TQQQ']);
    await a.press('cs:1:i');
    expect(a.captures).toHaveLength(1);
    expect(a.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
  });

  test('no active IB run: the reply names IB, in Korean for a Korean setup', async () => {
    const en = await asked();
    await en.press('cs:1:i');
    expect(en.sent.map((m) => m.text)).toEqual(['No active IB run for TQQQ — use /capture <runId> to pick one.']);
    const ko = await asked({ lang: 'ko' });
    await ko.press('cs:1:i');
    expect(ko.sent.map((m) => m.text)).toEqual([t('capture-no-run', 'ko', { ticker: 'TQQQ', strategy: t('capture-choice-ib', 'ko') })]);
  });

  test('a second press after the IB answer is refused as already answered', async () => {
    const a = await asked({ ib: true });
    await a.press('cs:1:i');
    a.sent.length = 0;
    await a.press('cs:1:i');
    await a.press('cs:1:v');
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-answered', 'en'), t('capture-choice-answered', 'en')]);
    expect(a.ib.pending).toHaveLength(3);
    expect(a.vr.pending).toHaveLength(0);
  });
});

describe('a letter that is not an answer', () => {
  test.each(['cs:1:q', 'cs:1:I', 'cs:1:ib', 'cs:1:'])('%s is refused: nothing is answered, taken in or sent', async (data) => {
    const a = await asked({ ib: true });
    await a.press(data);
    expect(a.sent).toEqual([]);
    expect(a.choices[0]!.answer).toBeNull();
    expect(a.ib.pending).toHaveLength(0);
    expect(a.vr.pending).toHaveLength(0);
    expect(a.pending).toHaveLength(0);
    expect(a.captures).toHaveLength(0);
  });
});

describe('a failure on an IB photo names IB', () => {
  test('a failed take-in says "for IB" and asks for the screenshot again', async () => {
    const a = await asked({ ib: true });
    a.repos.ibPendingRepo.insertMany = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:i'));
    expect(a.sent.map((m) => m.text)).toEqual([IB_FAILED]);
    expect(a.ib.pending).toHaveLength(0);
  });

  test('a take-in that worked but whose reply failed says "for IB" and does not ask for the screenshot again', async () => {
    const a = await asked({ ib: true });
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:i'));
    expect(a.ib.pending).toHaveLength(3);
    expect(a.sent.map((m) => m.text)).toEqual([IB_REPLY_FAILED]);
  });

  test('the texts are Korean for a Korean setup, with the IB label filled in', async () => {
    const a = await asked({ ib: true, lang: 'ko' });
    a.repos.ibPendingRepo.insertMany = async () => { throw new Error('db-down'); };
    await silenced(() => a.press('cs:1:i'));
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-failed', 'ko', { strategy: t('capture-choice-ib', 'ko') })]);
  });
});

describe('a photo pinned to an IB run', () => {
  test('is parked, read at once, and answered with the IB line', async () => {
    const a = await asker({ ib: true });
    const ibId = a.ib.runs[0]!.id;
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${ibId}`, 5);
    expect(a.vision.calls).toBe(1);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]).toMatchObject({ answer: 'pinned', image: { base64: '' } });
    expect(a.sent.map((m) => m.text)).not.toContain(QUESTION_EN);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.text.startsWith(`IB run #${ibId} TQQQ: fills waiting: ${THREE.length}.`)).toBe(true);
    expect(a.ib.pending).toHaveLength(3);
  });

  test('behind a parked photo it waits, and is read without a question once the parked one is answered', async () => {
    const a = await asker({ ib: true });
    const ibId = a.ib.runs[0]!.id;
    await a.photo(10);
    await a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${ibId}`, 11);
    expect(a.vision.calls).toBe(0);
    expect(a.ib.pending).toHaveLength(0);
    a.sent.length = 0;
    await a.press('cs:1:x');
    expect(a.choices[1]!.answer).toBe('pinned');
    expect(a.ib.pending).toHaveLength(3);
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-cancelled', 'en'), expect.stringMatching(new RegExp(`^IB run #${ibId} TQQQ`))]);
  });
});
