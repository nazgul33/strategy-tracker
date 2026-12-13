import { describe, expect, spyOn, test } from 'bun:test';
import { makeLiveSettings } from '../src/wire/live-settings';
import { PNG_B64, activeRun, fakeSettingsRepo as settingsOf, makeCapture, photoAs } from './wire-capture-fakes';

const refused = (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch;

describe('Telegram screenshots follow the saved vision settings', () => {
  test('nothing configured: the not-set-up line, once, nothing stored; after a save the next photo is read', async () => {
    const settings = settingsOf();
    const live = makeLiveSettings({ settingsRepo: settings, env: { digestLang: 'en' } });
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], getVision: live.vision });
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' });
    expect(h.sent.map((s) => s.text)).toEqual(['Vision is not set up — this screenshot was not kept and nothing was read. Set the vision URL and model on the Settings page, then send the screenshot again.']);
    expect(h.captures).toHaveLength(0);
    expect(h.pending).toHaveLength(0);
    expect(h.choices).toHaveLength(0);
    expect(h.sent[0]!.text).not.toMatch(/restart/i);
    settings.rows.visionBaseUrl = 'http://lm/v1';
    settings.rows.visionModel = 'm';
    h.sent.length = 0;
    await photoAs(h, 'mr');
    expect(h.sent.map((s) => s.text)).toEqual(['Booked NVDA buy 10 sh @ $180.50 on 2026-11-10 — confirm?']);
  });

  test('a photo refused as not set up is recorded as a call with that outcome, and nothing else', async () => {
    const live = makeLiveSettings({ settingsRepo: settingsOf(), env: { digestLang: 'en' } });
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], getVision: live.vision });
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' });
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1');
    expect(h.records.calls).toMatchObject([
      { source: 'telegram', purpose: 'read', outcome: 'not-configured', strategy: null, runId: null, fills: 0, ms: 0 },
      { outcome: 'not-configured', runId: 1 },
    ]);
    expect(h.records.calls[0]!.imageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(h.records.reads).toEqual([]);
    expect(h.captures).toHaveLength(0);
  });

  test('a call that cannot be recorded does not change the answer', async () => {
    const live = makeLiveSettings({ settingsRepo: settingsOf(), env: { digestLang: 'en' } });
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], getVision: live.vision });
    h.repos.visionCallRepo.insert = async () => { throw new Error('db down'); };
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
      await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' });
    } finally { errors.mockRestore(); }
    expect(h.sent.map((x) => x.text)).toEqual(['Vision is not set up — this screenshot was not kept and nothing was read. Set the vision URL and model on the Settings page, then send the screenshot again.']);
  });

  test('the Korean line', async () => {
    const live = makeLiveSettings({ settingsRepo: settingsOf(), env: { digestLang: 'ko' } });
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], getVision: live.vision, lang: 'ko' });
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' });
    expect(h.sent.map((s) => s.text)).toEqual(['비전이 설정되지 않아 이 스크린샷은 보관하지 않았고 아무것도 읽지 않았습니다. 설정 페이지에서 비전 URL과 모델을 입력한 뒤 스크린샷을 다시 보내 주세요.']);
  });

  test('a failed read names the URL and model of that read; a save changes the next one', async () => {
    const settings = settingsOf({ visionBaseUrl: 'http://old/v1', visionModel: 'old-model' });
    const live = makeLiveSettings({ settingsRepo: settings, env: { digestLang: 'en' } });
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], getVision: live.vision, fetchImpl: refused });
    await photoAs(h, 'mr');
    settings.rows.visionBaseUrl = 'http://new/v1';
    settings.rows.visionModel = 'new-model';
    await photoAs(h, 'mr');
    const lines = h.sent.map((s) => s.text.split('\n')[1]);
    expect(lines).toEqual([
      'In use: model old-model (Settings), URL http://old/v1 (Settings), key (not set).',
      'In use: model new-model (Settings), URL http://new/v1 (Settings), key (not set).',
    ]);
    expect(h.sent.map((s) => s.text).join('\n')).not.toMatch(/restart/i);
  });
});
