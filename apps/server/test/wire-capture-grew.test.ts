import { describe, expect, test } from 'bun:test';
import { parseUsd } from '@st/core';
import type { Lang } from '@st/telegram/i18n';
import { activeRun, makeCapture, photoAs } from './wire-capture-fakes';
import { seedRead } from './read-seed';

// One buy of 10 NVDA read with its order identity (ordered 10, order time 22:00:25).
const read10 = (async () => {
  const content = JSON.stringify({
    fills: [{ side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10', orderType: '매수/LOC', orderPrice: '180.50', orderedShares: 10, orderTime: '22:00:25' }],
  });
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) } as unknown as Response;
}) as unknown as typeof fetch;

const waiting4 = {
  runId: 1, captureId: null, bucketIdx: null, side: 'buy' as const, ticker: 'NVDA', shares: 4, price: parseUsd('180.50'), fee: null,
  filledOn: '2026-11-10', status: 'pending' as const,
};

// What the waiting row's screenshot said: its order identity.
const waiting4Read = {
  side: 'buy' as const, ticker: 'NVDA', shares: 4, price: parseUsd('180.50'), filledOn: '2026-11-10', orderType: '매수/LOC', orderPrice: parseUsd('180.50'), orderPriceRead: true,
  orderedShares: 10, orderTime: '22:00:25',
};

const booked4 = {
  runId: 1, bucketIdx: 0, side: 'buy' as const, ticker: 'NVDA', shares: 4, price: parseUsd('180.50'), fee: 0, filledOn: '2026-11-10', source: 'capture' as const,
  orderType: 'unknown' as const, orderPrice: parseUsd('180.50'), orderedShares: 10, orderTime: '22:00:25',
};

async function grewAgainst(kind: 'pending' | 'booked', lang: Lang) {
  const h = makeCapture({ runs: [activeRun(1, 'NVDA')], fetchImpl: read10, lang });
  if (kind === 'pending') await seedRead(h.records.captureReadRepo, 'mr', await h.repos.pendingRepo.insert(waiting4), waiting4Read);
  else await h.repos.fillRepo.insert(booked4);
  await photoAs(h, 'mr');
  return h;
}

const booked3and4 = [3, 4].map((shares) => ({ ...booked4, shares }));

describe('capture onPhoto — a grown order', () => {
  test('against a waiting row: one conflict line, no new row', async () => {
    const h = await grewAgainst('pending', 'en');
    expect(h.sent.map((s) => s.text)).toEqual([
      '⚠️ Conflict: buy NVDA on 2026-11-10 — the screenshot shows 10 sh @ $180.50, but pending row #1 has 4 sh @ $180.50. Resolve that row first: edit it to 10 sh in the web app and confirm it, or confirm it and send this screenshot again.',
    ]);
    expect(h.pending.length).toBe(1);
  });

  test('against a waiting row, in ko', async () => {
    const h = await grewAgainst('pending', 'ko');
    expect(h.sent.map((s) => s.text)).toEqual([
      '⚠️ 충돌: 2026-11-10 NVDA buy — 스크린샷에는 10주 @ $180.50, 대기 중 행 #1에는 4주 @ $180.50입니다. 먼저 해당 행을 처리하세요: 웹 앱에서 10주로 수정한 뒤 확인하거나, 확인한 뒤 이 스크린샷을 다시 보내세요.',
    ]);
  });

  test('against a booked fill: the line points at the correction in Pending', async () => {
    const h = await grewAgainst('booked', 'en');
    expect(h.sent.map((s) => s.text)).toEqual([
      '⚠️ Conflict: buy NVDA on 2026-11-10 — the screenshot shows 10 sh @ $180.50, but booked fill #1 has 4 sh @ $180.50. Correction listed in Pending.',
    ]);
    expect(h.pending.length).toBe(0);
    expect(h.corrections[0]).toMatchObject({ fillId: 1, bookedShares: 4, proposedShares: 10, status: 'open' });
  });

  test('against a booked fill, in ko', async () => {
    const h = await grewAgainst('booked', 'ko');
    expect(h.sent.map((s) => s.text)).toEqual([
      '⚠️ 충돌: 2026-11-10 NVDA buy — 스크린샷에는 10주 @ $180.50, 기록된 체결 #1에는 4주 @ $180.50입니다. 수정 제안은 \'확인 대기\'에서 처리하세요.',
    ]);
  });

  test('a dismissed grown correction names the share change', async () => {
    for (const [lang, text] of [
      ['en', 'ℹ️ buy NVDA on 2026-11-10 — booked fill #1: 4 → 10 sh @ $180.50. You dismissed this correction before; not listed again.'],
      ['ko', 'ℹ️ 2026-11-10 NVDA buy — 기록된 체결 #1: 4 → 10주 @ $180.50. 이전에 무시한 수정 제안이므로 다시 표시하지 않습니다.'],
    ] as const) {
      const h = makeCapture({ runs: [activeRun(1, 'NVDA')], fetchImpl: read10, lang });
      await h.repos.fillRepo.insert(booked4);
      const id = await h.repos.correctionRepo.insert({
        runId: 1, fillId: 1, captureId: null, side: 'buy', ticker: 'NVDA', bookedShares: 4, bookedFilledOn: '2026-11-10',
        bookedPrice: parseUsd('180.50'), bookedFee: 0, proposedPrice: parseUsd('180.50'), proposedFee: 0, proposedShares: 10,
      });
      await h.repos.correctionRepo.decide(id, 'dismissed');
      await photoAs(h, 'mr');
      expect(h.sent.map((s) => s.text)).toEqual([text]);
      expect(h.corrections.length).toBe(1);
    }
  });

  test('an order booked in several fills is flagged and no correction is made', async () => {
    for (const [lang, text] of [
      ['en', '⚠️ Conflict: buy NVDA on 2026-11-10 — the screenshot shows 10 sh @ $180.50, but this order is booked in 2 fills (7 sh in all, the first is #1). Check the fills yourself; no correction was made.'],
      ['ko', '⚠️ 충돌: 2026-11-10 NVDA buy — 스크린샷에는 10주 @ $180.50, 이 주문은 체결 2건(합계 7주, 첫 번째는 #1)으로 기록되어 있습니다. 체결을 직접 확인하세요. 수정 제안은 만들지 않았습니다.'],
    ] as const) {
      const h = makeCapture({ runs: [activeRun(1, 'NVDA')], fetchImpl: read10, lang });
      for (const f of booked3and4) await h.repos.fillRepo.insert(f);
      await photoAs(h, 'mr');
      expect(h.sent.map((s) => s.text)).toEqual([text]);
      expect(h.corrections.length).toBe(0);
      expect(h.pending.length).toBe(0);
    }
  });
});
