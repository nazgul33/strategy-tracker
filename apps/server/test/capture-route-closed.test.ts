import { describe, expect, test } from 'bun:test';
import { t } from '@st/telegram/i18n';
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route';
import { PNG_B64, activeRun, makeCapture, makeCaptureFakes, visionFetch } from './wire-capture-fakes';
import { NO_SNAPSHOT } from './booking-fakes';
import { routing as ivRouting, TQ, visionOf } from './capture-route-ib-fixture';

// A screenshot pinned to a closed mean-reversion run is refused before the vision call: nothing is read, stored or waiting.
function routing(status: 'active' | 'paused' | 'closed') {
  const run = { ...activeRun(1, 'NVDA'), status };
  const fakes = makeCaptureFakes({ runs: [run] });
  let visionCalls = 0;
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    visionCalls++;
    return visionFetch(...args);
  }) as unknown as typeof fetch;
  const route = makeCaptureRouting({
    repos: fakes.repos,
    vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
    getVisionApiKey: async () => ({ key: 'k', source: 'settings' }),
    today: () => '2026-11-10',
    fetchImpl,
  });
  const events: CaptureEvent[] = [];
  const run1 = () => route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: 1 }, async (e) => { events.push(e); });
  return { ...fakes, events, run1, visionCalls: () => visionCalls };
}

describe('a screenshot pinned to a closed MR run', () => {
  test('one run-closed event, no vision call, nothing stored', async () => {
    const r = routing('closed');
    await r.run1();
    expect(r.events).toEqual([{ type: 'run-closed', runId: 1, ticker: 'NVDA' }]);
    expect(r.visionCalls()).toBe(0);
    expect(r.captures.length).toBe(0);
    expect(r.pending.length).toBe(0);
  });

  for (const status of ['active', 'paused'] as const) {
    test(`a ${status} run still takes it in`, async () => {
      const r = routing(status);
      await r.run1();
      expect(r.events.map((e) => e.type)).toEqual(['outcome']);
      expect(r.visionCalls()).toBe(1);
      expect(r.captures.length).toBe(1);
      expect(r.pending.length).toBe(1);
    });
  }

  test('a pinned upload to a closed VR run is refused: one run-closed event, no vision call, nothing stored', async () => {
    const r = ivRouting({ fetchImpl: visionOf([TQ()]) });
    const id = await r.vrRun();
    await r.repos.vrRunRepo.updateStatus(id, 'closed');
    await r.run(id);
    expect(r.events).toEqual([{ type: 'run-closed', runId: id, ticker: 'TQQQ' }]);
    expect(r.visionCalls()).toBe(0);
    expect(r.captures).toEqual([]);
    expect(r.vr.pending).toEqual([]);
  });

  for (const status of ['active', 'paused'] as const) {
    test(`a pin to a ${status} VR run is still taken in`, async () => {
      const r = ivRouting({ fetchImpl: visionOf([TQ()]) });
      const id = await r.vrRun();
      await r.repos.vrRunRepo.updateStatus(id, status);
      await r.run(id);
      expect(r.events.map((e) => e.type)).toEqual(['vr-outcome']);
      expect(r.visionCalls()).toBe(1);
    });
  }

  test('a pin to a closed IB run is still taken in: no run-closed, the vision call happens', async () => {
    const r = ivRouting({ fetchImpl: visionOf([TQ()]) });
    const id = await r.ibRun();
    await r.repos.ibRunRepo.updateStatus(id, 'closed', null);
    await r.run(id);
    expect(r.events.map((e) => e.type)).toEqual(['ib-outcome']);
    expect(r.visionCalls()).toBe(1);
  });

  test('Telegram: a pinned photo of a closed run is answered in en and ko, nothing stored', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const h = makeCapture({ runs: [{ ...activeRun(5, 'NVDA'), status: 'closed' }], lang });
      await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '/capture 5');
      expect(h.captures.length).toBe(0);
      expect(h.pending.length).toBe(0);
      expect(h.sent.map((s) => s.text)).toEqual([t('capture-run-closed', lang, { id: 5, ticker: 'NVDA' })]);
    }
    expect(t('capture-run-closed', 'en', { id: 5, ticker: 'NVDA' })).toBe('Run #5 NVDA is closed: this screenshot was not read and nothing was added.');
    expect(t('capture-run-closed', 'ko', { id: 5, ticker: 'NVDA' })).toBe('런 #5 NVDA은(는) 종료되어 이 스크린샷을 읽지 않았고 추가된 것은 없습니다.');
  });

  test('Telegram: Yes on a pending row of a closed run is refused in words, the row stays pending; No rejects it', async () => {
    for (const lang of ['en', 'ko'] as const) {
      const run = activeRun(1, 'NVDA');
      const h = makeCapture({ runs: [run], lang });
      const id = await h.repos.pendingRepo.insert({ runId: 1, captureId: null, bucketIdx: null, side: 'buy', ticker: 'NVDA', shares: 10, price: 1805000n, fee: null, filledOn: '2026-11-10', status: 'pending', ...NO_SNAPSHOT });
      run.status = 'closed';
      await h.handlers.onConfirm('777', `yes:${id}`, true);
      expect(h.sent.map((s) => s.text)).toEqual([t('confirm-err-run-closed', lang)]);
      expect(h.fills.length).toBe(0);
      expect(h.pending[0]!.status).toBe('pending');
      await h.handlers.onConfirm('777', `no:${id}`, false);
      expect(h.pending[0]!.status).toBe('rejected');
    }
    expect(t('confirm-err-run-closed', 'en')).toBe('This run is closed: its fills can no longer be booked. Tap No to reject this fill.');
    expect(t('confirm-err-run-closed', 'ko')).toBe('이 런은 종료되어 체결을 더 이상 기록할 수 없습니다. \'No\'를 눌러 이 체결을 반려하세요.');
  });
});
