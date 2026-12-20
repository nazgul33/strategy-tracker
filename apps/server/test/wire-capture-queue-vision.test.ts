import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import type { VisionNow } from '../src/wire/live-settings';
import { PNG_B64, staticVision } from './wire-capture-fakes';
import { QUESTION_EN, THREE, asker, silenced, visionOf } from './wire-capture-question-fixture';

const NOT_SET = (over: Partial<VisionNow> = {}) => staticVision({ baseUrl: null, baseUrlSource: 'none', model: null, modelSource: 'none', apiKey: null, apiKeySource: 'none', ...over });
const NOT_KEPT_EN = 'Vision is not set up — this screenshot was not kept and nothing was read. Set the vision URL and model on the Settings page, then send the screenshot again.';

const pinned = (a: Awaited<ReturnType<typeof asker>>, messageId: number) =>
  a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);

describe('a photo while vision is not configured', () => {
  test('an un-pinned photo gets the line at once: no row parked, no question, no read', async () => {
    const a = await asker({ getVision: NOT_SET() });
    await a.photo(10);
    expect(a.sent.map((m) => m.text)).toEqual([t('vision-not-configured', 'en')]);
    expect(a.sent[0]!.text).toBe(NOT_KEPT_EN);
    expect(a.choices).toHaveLength(0);
    expect(a.vision.calls).toBe(0);
  });

  test('a pinned photo too', async () => {
    const a = await asker({ getVision: NOT_SET() });
    await pinned(a, 11);
    expect(a.sent.map((m) => m.text)).toEqual([NOT_KEPT_EN]);
    expect(a.choices).toHaveLength(0);
    expect(a.vision.calls).toBe(0);
  });

  test('a URL without a model, or a model without a URL, counts as not configured', async () => {
    for (const over of [{ model: null, modelSource: 'none' }, { baseUrl: null, baseUrlSource: 'none' }] as Partial<VisionNow>[]) {
      const a = await asker({ getVision: staticVision(over) });
      await a.photo(10);
      expect(a.sent.map((m) => m.text)).toEqual([NOT_KEPT_EN]);
      expect(a.choices).toHaveLength(0);
    }
  });

  test('the line is worded in the language in effect', async () => {
    const a = await asker({ getVision: NOT_SET(), lang: 'ko' });
    await a.photo(10);
    expect(a.sent.map((m) => m.text)).toEqual([t('vision-not-configured', 'ko')]);
    expect(a.sent[0]!.text).toContain('보관하지 않았');
  });

  test('a photo parked earlier stays; the new photo is answered with the line and is not parked', async () => {
    let configured = true;
    const live = staticVision();
    const a = await asker({ getVision: async () => (configured ? live() : NOT_SET()()) });
    await a.photo(10);
    configured = false;
    a.sent.length = 0;
    await a.photo(11);
    expect(a.sent.map((m) => m.text)).toEqual([NOT_KEPT_EN]);
    expect(a.choices).toHaveLength(1);
  });

  test('once configured, the next photo is parked and asked as before', async () => {
    let configured = false;
    const set = staticVision({ apiKey: 'k' });
    const a = await asker({ getVision: async () => (configured ? set() : NOT_SET()()) });
    await a.photo(10);
    expect(a.choices).toHaveLength(0);
    configured = true;
    a.sent.length = 0;
    await a.photo(11);
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.choices).toHaveLength(1);
    expect(a.choices[0]!.askedAt).not.toBeNull();
  });

  test('a settings read that fails parks and asks as before (the read decides later)', async () => {
    const a = await asker({ getVision: async () => { throw new Error('settings down'); } });
    await silenced(() => a.photo(10));
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN]);
    expect(a.choices).toHaveLength(1);
  });
});

describe('the limit a read in flight started with', () => {
  test('a photo read on the lane records the limit it started with, and drops it at the end', async () => {
    const a = await asker({ visionTimeoutMs: 90_000 });
    const seen: number[] = [];
    const inner = visionOf(THREE);
    a.vision.impl = (async (...args: Parameters<typeof fetch>) => { seen.push(a.inflight.maxLimitMs(0)); return inner(...args); }) as typeof fetch;
    await a.photo(10);
    await a.press('cs:1:v');
    await a.handlers.settled();
    expect(seen).toEqual([90_000]);
    expect(a.inflight.count()).toBe(0);
    expect(a.inflight.maxLimitMs(0)).toBe(0);
  });
});

describe('a row parked before vision was cleared', () => {
  test('at its read the route answers the line, the row is finished and no vision call is made', async () => {
    let configured = true;
    const set = staticVision({ apiKey: 'k' });
    const a = await asker({ getVision: async () => (configured ? set() : NOT_SET()()) });
    await a.photo(10);
    configured = false;
    a.sent.length = 0;
    await a.press('cs:1:v');
    await a.handlers.settled();
    expect(a.sent.map((m) => m.text)).toContain(NOT_KEPT_EN);
    expect(a.choices[0]).toMatchObject({ answer: 'vr', image: { base64: '' } });
    expect(a.vision.calls).toBe(0);
  });
});
