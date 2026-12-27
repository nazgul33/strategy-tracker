import { describe, expect, test } from 'bun:test';

import { createApi, type Api } from './api';
import type { Http } from './api';

const SIM = { from: '2026-01-02', to: '2026-06-30', poolCents: 1000, costPpm: 200 };
const FILL = { side: 'buy' as const, shares: 1, price: '1', filledOn: '2026-12-08' };
const VISION = { visionBaseUrl: 'http://typed/v1', visionModel: 'm' };

type Row = [name: string, call: (a: Api) => Promise<unknown>, method: string, url: string, body?: unknown];

// The calls that api.test.ts, api.fills.test.ts and api.pending.test.ts do not check.
const CASES: Row[] = [
  ['listRuns', (a) => a.listRuns(), 'GET', '/api/mr/runs'],
  ['createRun', (a) => a.createRun({ name: 'R', ticker: 'abc', costPpm: 200, poolCents: 1000 }), 'POST', '/api/mr/runs', { name: 'R', ticker: 'ABC', costPpm: 200, poolCents: 1000 }],
  ['getRun', (a) => a.getRun(3), 'GET', '/api/mr/runs/3'],
  ['setRunStatus', (a) => a.setRunStatus(3, 'paused'), 'PATCH', '/api/mr/runs/3', { status: 'paused' }],
  ['setPool', (a) => a.setPool(3, 2000, 1000), 'POST', '/api/mr/runs/3/pool', { amountCents: 2000, fromPoolCents: 1000 }],
  ['priceHistory', (a) => a.priceHistory(3, '2026-01-02'), 'GET', '/api/mr/runs/3/price-history?start=2026-01-02'],
  ['listOrders', (a) => a.listOrders(3, '2026-12-08'), 'GET', '/api/mr/runs/3/orders?date=2026-12-08'],
  ['listFills', (a) => a.listFills(3), 'GET', '/api/mr/runs/3/fills'],
  ['addManualFill', (a) => a.addManualFill(3, FILL), 'POST', '/api/mr/runs/3/fills', FILL],
  ['recalcRun', (a) => a.recalcRun(3), 'POST', '/api/mr/runs/3/recalc', {}],
  ['dismissCorrection', (a) => a.dismissCorrection(7), 'POST', '/api/mr/corrections/7/dismiss', {}],
  ['runSim', (a) => a.runSim({ ...SIM, ticker: 'abc' }), 'POST', '/api/mr/sim', { ticker: 'ABC', ...SIM }],
  ['listSimRuns', (a) => a.listSimRuns(), 'GET', '/api/mr/sim'],
  ['getSimRun', (a) => a.getSimRun(4), 'GET', '/api/mr/sim/4'],
  // Shared by every strategy, so they stay outside /api/mr.
  ['login', (a) => a.login('pw'), 'POST', '/api/login', { password: 'pw' }],
  ['listNotifications', (a) => a.listNotifications(3), 'GET', '/api/runs/3/notifications'],
  ['triggerMorning', (a) => a.triggerMorning(), 'POST', '/api/trigger/morning', {}],
  ['getSettings', (a) => a.getSettings(), 'GET', '/api/settings'],
  ['testVision', (a) => a.testVision(VISION), 'POST', '/api/settings/vision-test', VISION],
  ['listVisionModels', (a) => a.listVisionModels({ visionBaseUrl: 'http://typed/v1' }), 'POST', '/api/settings/vision-models', { visionBaseUrl: 'http://typed/v1' }],
];

describe('the verbs, addresses and bodies of the mean-reversion and shared calls', () => {
  for (const [name, run, method, url, body] of CASES) {
    test(name, async () => {
      const calls: { url: string; init?: RequestInit }[] = [];
      const http: Http = async (u, init) => {
        calls.push({ url: u, init });
        return Response.json({});
      };
      await run(createApi(http, { getToken: () => null }));
      expect(calls.map((c) => [c.init?.method ?? 'GET', c.url])).toEqual([[method, url]]);
      if (body === undefined) expect(calls[0]!.init?.body).toBeUndefined();
      else expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    });
  }
});
