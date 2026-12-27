import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { IB_FAILED, asked, silenced } from './wire-capture-question-fixture';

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

  test('no active IB run: the reply names IB, in Korean for a Korean setup', async () => {
    const en = await asked();
    await en.press('cs:1:i');
    expect(en.sent.map((m) => m.text)).toEqual(['No active IB run for TQQQ — use /capture <runId> to pick one.']);
    const ko = await asked({ lang: 'ko' });
    await ko.press('cs:1:i');
    expect(ko.sent.map((m) => m.text)).toEqual([t('capture-no-run', 'ko', { ticker: 'TQQQ', strategy: t('capture-choice-ib', 'ko') })]);
  });
});

describe('a failure on an IB photo names IB', () => {
  test('a failed take-in says "for IB" and asks for the screenshot again, in Korean too; a failed reply does not ask for it again', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const a = await asked({ ib: true, lang });
      a.repos.ibPendingRepo.insertMany = async () => { throw new Error('db-down'); };
      await silenced(() => a.press('cs:1:i'));
      expect(a.sent.map((m) => m.text)).toEqual([lang === 'en' ? IB_FAILED : t('capture-choice-failed', 'ko', { strategy: t('capture-choice-ib', 'ko') })]);
      expect(a.ib.pending).toHaveLength(0);
    }
    const b = await asked({ ib: true });
    b.fail.next = 1;
    await silenced(() => b.press('cs:1:i'));
    expect(b.ib.pending).toHaveLength(3);
    expect(b.sent.map((m) => m.text)).toEqual([IB_REPLY_FAILED]);
  });
});
