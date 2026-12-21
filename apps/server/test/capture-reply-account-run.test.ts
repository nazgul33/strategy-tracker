import { describe, expect, test } from 'bun:test';
import { makeCaptureHandlers } from '../src/wire/capture';
import { makeInlineLane } from '../src/wire/capture-lane';
import { PNG_B64, activeRun, makeCaptureFakes, staticVision, visionFetch } from './wire-capture-fakes';

describe('the Telegram reply to a photo pinned to an account run', () => {
  test('the pinned photo reply is the broker refusal', async () => {
    const expected = { en: 'Run #12 gets its fills from Meritz.', ko: '런 #12은(는) 메리츠증권에서 체결을 받습니다.' } as const;
    for (const lang of ['en', 'ko'] as const) {
      const fakes = makeCaptureFakes({ runs: [activeRun(12, 'NVDA')] });
      const sent: { chatId: string; text: string; extra?: Record<string, unknown> }[] = [];
      let visionCalls = 0;
      const handlers = makeCaptureHandlers({
        maskScreenshots: false,
        lane: makeInlineLane(),
        repos: { ...fakes.repos, runBrokerRepo: { accountRuns: async () => new Map([[12, 'meritz']]) } },
        getVision: staticVision(),
        today: () => '2026-11-10',
        lang,
        allowedChatIds: [],
        fetchImpl: (async (...a: Parameters<typeof fetch>) => { visionCalls++; return visionFetch(...a); }) as unknown as typeof fetch,
        send: async (chatId, text, extra) => { sent.push({ chatId, text, extra }); },
      });
      await handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#12', 55);
      expect(sent.map((s) => s.text)).toEqual([expected[lang]]);
      expect(sent[0]!.extra).toEqual({ reply_parameters: { message_id: 55, allow_sending_without_reply: true } });
      expect(visionCalls).toBe(0);
      expect(fakes.captures.length).toBe(0);
    }
  });
});
