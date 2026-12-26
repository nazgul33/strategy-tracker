import { describe, expect, test } from 'bun:test';

import { createApi, type Api } from './api';
import type { Http } from './api';

const SIM = { from: '2026-01-02', to: '2026-06-30', poolCents: 1000, costPpm: 200 };
const FILL = { side: 'buy' as const, shares: 1, price: '1', filledOn: '2026-12-08' };
const PENDING = { side: 'buy' as const, shares: 1, price: '1', fee: null, filledOn: '2026-12-08' };

const CASES: [name: string, call: (a: Api) => Promise<unknown>, method: string, url: string][] = [
  ['listRuns', (a) => a.listRuns(), 'GET', '/api/mr/runs'],
  ['createRun', (a) => a.createRun({ name: 'R', ticker: 'abc', costPpm: 200, poolCents: 1000 }), 'POST', '/api/mr/runs'],
  ['getRun', (a) => a.getRun(3), 'GET', '/api/mr/runs/3'],
  ['setRunStatus', (a) => a.setRunStatus(3, 'paused'), 'PATCH', '/api/mr/runs/3'],
  ['bulkSetRunStatus', (a) => a.bulkSetRunStatus([3], 'closed'), 'POST', '/api/mr/runs/bulk-status'],
  ['setPool', (a) => a.setPool(3, 2000, 1000), 'POST', '/api/mr/runs/3/pool'],
  ['setGaps', (a) => a.setGaps(3, { buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0 }), 'POST', '/api/mr/runs/3/gaps'],
  ['priceHistory', (a) => a.priceHistory(3, '2026-01-02'), 'GET', '/api/mr/runs/3/price-history?start=2026-01-02'],
  ['listOrders', (a) => a.listOrders(3, '2026-12-08'), 'GET', '/api/mr/runs/3/orders?date=2026-12-08'],
  ['cancelOrder', (a) => a.cancelOrder(3, 9, 'stale-price'), 'POST', '/api/mr/runs/3/orders/9/cancel'],
  ['listFills', (a) => a.listFills(3), 'GET', '/api/mr/runs/3/fills'],
  ['addManualFill', (a) => a.addManualFill(3, FILL), 'POST', '/api/mr/runs/3/fills'],
  ['updateFill', (a) => a.updateFill(3, 9, { qty: 1, priceCents: 100 }), 'PUT', '/api/mr/runs/3/fills/9'],
  ['deleteFill', (a) => a.deleteFill(3, 9), 'DELETE', '/api/mr/runs/3/fills/9'],
  ['moveFills', (a) => a.moveFills(3, { fillIds: [9], toBucket: 2 }), 'POST', '/api/mr/runs/3/fills/move'],
  ['recalcRun', (a) => a.recalcRun(3), 'POST', '/api/mr/runs/3/recalc'],
  ['confirmChecked', (a) => a.confirmChecked(3, { groups: [] }), 'POST', '/api/mr/runs/3/pending/confirm-checked'],
  ['pendingView', (a) => a.pendingView(), 'GET', '/api/mr/pending/view'],
  ['pendingView of one run', (a) => a.pendingView(3), 'GET', '/api/mr/pending/view?runId=3'],
  ['updatePending', (a) => a.updatePending(9, PENDING), 'PUT', '/api/mr/pending/9'],
  ['rejectPending', (a) => a.rejectPending(9), 'POST', '/api/mr/pending/9/reject'],
  ['dismissCorrection', (a) => a.dismissCorrection(7), 'POST', '/api/mr/corrections/7/dismiss'],
  ['runSim', (a) => a.runSim({ ...SIM, ticker: 'abc' }), 'POST', '/api/mr/sim'],
  ['updateSimRun', (a) => a.updateSimRun(4, SIM), 'PUT', '/api/mr/sim/4'],
  ['saveSimRun', (a) => a.saveSimRun(4), 'POST', '/api/mr/sim/4/save'],
  ['deleteSimRun', (a) => a.deleteSimRun(4), 'DELETE', '/api/mr/sim/4'],
  ['listSimRuns', (a) => a.listSimRuns(), 'GET', '/api/mr/sim'],
  ['getSimRun', (a) => a.getSimRun(4), 'GET', '/api/mr/sim/4'],
  // Shared by every strategy, so they stay outside /api/mr.
  ['listNotifications', (a) => a.listNotifications(3), 'GET', '/api/runs/3/notifications'],
  ['triggerMorning', (a) => a.triggerMorning(), 'POST', '/api/trigger/morning'],
];

describe('the addresses of the mean-reversion calls', () => {
  test.each(CASES)('%s', async (_name, run, method, url) => {
    const calls: [string, string][] = [];
    const http: Http = async (u, init) => {
      calls.push([init?.method ?? 'GET', u]);
      return Response.json({});
    };
    await run(createApi(http, { getToken: () => null }));
    expect(calls).toEqual([[method, url]]);
  });
});
