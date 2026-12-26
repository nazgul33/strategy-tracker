import { describe, expect, test } from 'bun:test';
import { parseUsd } from '@st/core';
import { t } from '@st/telegram/i18n';
import { cancelOpenMrOrders } from '../src/domain/mr/order-ops';
import type { OrderRecord } from '../src/domain/repo-types';
import { activeRun, makeCapture } from './wire-capture-fakes';

// What a close cancels no longer shows on Telegram /orders: the read keeps its open-only filter and the closed run's orders are cancelled.
describe('the close summary text', () => {
  test('is worded in en and ko with the broker reminder', () => {
    expect(t('run-closed-orders-cancelled', 'en', { id: 3, ticker: 'AAPL', count: 2 })).toBe('🚫 Run #3 AAPL closed. Open orders cancelled here: 2. Cancel any still live at your broker.');
    expect(t('run-closed-orders-cancelled', 'ko', { id: 3, ticker: 'AAPL', count: 2 })).toBe('🚫 런 #3 AAPL 종료. 여기서 취소한 미체결 주문: 2건. 증권사에 아직 남아 있는 주문도 취소하세요.');
  });
});

describe('/orders after a run is closed', () => {
  test('lists the open run alone once the closed run has had its open orders cancelled', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA'), activeRun(2, 'AAPL')] });
    const base = { bucketIdx: 0, tradeDate: '2026-11-10', skipReason: null, cancelReason: null, reportedAt: null } as const;
    const orders: OrderRecord[] = [
      { ...base, id: 1, runId: 1, kind: 'buy_loc', limitPrice: parseUsd('170.00'), shares: 10, status: 'open' },
      { ...base, id: 2, runId: 2, kind: 'sell_loc', limitPrice: parseUsd('200.00'), shares: 5, status: 'open' },
    ];
    h.repos.orderRepo.listOpenForDate = async (date) => orders.filter((o) => o.tradeDate === date && o.status === 'open');
    h.repos.orderRepo.listForRun = async (runId) => orders.filter((o) => o.runId === runId);
    h.repos.orderRepo.setStatus = async (id, status, reason) => {
      const o = orders.find((x) => x.id === id)!;
      o.status = status;
      if (reason !== undefined) o.cancelReason = reason;
    };
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toContain('Run #2 AAPL');

    expect(await cancelOpenMrOrders(h.repos, 2)).toBe(1);
    await h.handlers.onOrders('777');
    expect(h.sent[1]!.text).toBe('Run #1 NVDA\n#1 buy_loc 10 sh @ $170.00');
    expect(orders.find((o) => o.id === 2)).toMatchObject({ status: 'cancelled', cancelReason: 'strategy-change' });
  });
});
