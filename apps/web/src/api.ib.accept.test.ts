// The accept flags of the IB writes that can end a cycle, and the body an ApiError keeps.
import { describe, expect, test } from 'bun:test';

import { ApiError } from './api';
import type { IbApi } from './api.ib';
import { recorder } from './testing/ibApiRecorder';
import { CYCLE_ENDS_BODY } from './testing/ibCycleEnd';
import { IB_PENDING_BY_LABEL, SEEN_AS_EXPECTED_MAIN } from './testing/ibPending';

const FILL = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08', orderKind: 'main' } as const;
const FILL_BODY = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08', orderKind: 'main' };
const SETTLE_FILL = { side: 'sell', shares: 2, price: '73.04', fee: '' } as const;
const SPLIT = { kind: 'split', effectiveOn: '2026-12-08' } as const;
const RATIO = { effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 10 };
const ROW = IB_PENDING_BY_LABEL['as-expected'];
const SEEN = { seen: SEEN_AS_EXPECTED_MAIN };
const TOKEN = '0123456789ab';
const YES = { acceptCycleEnd: TOKEN };

type Row = [label: string, call: (api: IbApi) => Promise<unknown>, method: string, url: string, body: unknown];

const WITH_FLAG: Row[] = [
  ['addFill', (a) => a.addFill(5, FILL, YES), 'POST', '/api/ib/runs/5/fills', { ...FILL_BODY, ...YES }],
  ['updateFill', (a) => a.updateFill(5, 12, FILL, YES), 'PUT', '/api/ib/runs/5/fills/12', { ...FILL_BODY, ...YES }],
  ['deleteFill sends the flags as its body', (a) => a.deleteFill(5, 12, YES), 'DELETE', '/api/ib/runs/5/fills/12', YES],
  ['addCorrection', (a) => a.addCorrection(5, SPLIT, YES), 'POST', '/api/ib/runs/5/corrections', { ...SPLIT, ...YES }],
  ['enterSplit', (a) => a.enterSplit(5, RATIO, YES), 'POST', '/api/ib/runs/5/splits', { ...RATIO, ...YES }],
  ['removeSplit sends the flag as its body', (a) => a.removeSplit(5, '2026-12-08', YES), 'DELETE', '/api/ib/runs/5/splits/2026-12-08', YES],
  ['settleAsAssumed', (a) => a.settleAsAssumed(5, '2026-12-08', YES), 'POST', '/api/ib/runs/5/assumed', { through: '2026-12-08', ...YES }],
  ['settleByHand', (a) => a.settleByHand(5, '2026-12-08', [SETTLE_FILL], YES), 'PUT', '/api/ib/runs/5/assumed/2026-12-08', { fills: [{ side: 'sell', shares: 2, price: '73.04' }], ...YES }],
  ['confirmPending', (a) => a.confirmPending(5, ROW, undefined, YES), 'POST', '/api/ib/runs/5/pending/41/confirm', { ...SEEN, ...YES }],
  ['confirmPending with keepImage', (a) => a.confirmPending(5, ROW, true, YES), 'POST', '/api/ib/runs/5/pending/41/confirm', { ...SEEN, keepImage: true, ...YES }],
  ['confirmAllPending', (a) => a.confirmAllPending(5, YES), 'POST', '/api/ib/runs/5/pending/confirm-all', YES],
  ['confirmAllPending with the day', (a) => a.confirmAllPending(5, { acceptCycleEnd: TOKEN, acceptCycleEndOn: '2026-12-08' }), 'POST', '/api/ib/runs/5/pending/confirm-all', { acceptCycleEnd: TOKEN, acceptCycleEndOn: '2026-12-08' }],
  ['updateFill with rebookLater', (a) => a.updateFill(5, 12, FILL, { acceptCycleEnd: TOKEN, rebookLater: true }), 'PUT', '/api/ib/runs/5/fills/12', { ...FILL_BODY, ...YES, rebookLater: true }],
  ['deleteFill with rebookLater', (a) => a.deleteFill(5, 12, { rebookLater: true }), 'DELETE', '/api/ib/runs/5/fills/12', { rebookLater: true }],
  ['addFill with the day\'s other fills', (a) => a.addFill(5, FILL, { ...YES, alsoFills: [{ side: 'buy', shares: 5, price: '31', fee: '' }, { side: 'sell', shares: 2, price: '36.2', orderKind: 'take-profit', afterClose: true }] }), 'POST', '/api/ib/runs/5/fills',
    { ...FILL_BODY, ...YES, alsoFills: [{ side: 'buy', shares: 5, price: '31' }, { side: 'sell', shares: 2, price: '36.2', orderKind: 'take-profit', afterClose: true }] }],
  ['both flags', (a) => a.addFill(5, FILL, { acceptCycleEnd: TOKEN, acceptEarlyLoss: true }), 'POST', '/api/ib/runs/5/fills', { ...FILL_BODY, acceptCycleEnd: TOKEN, acceptEarlyLoss: true }],
];

const WITHOUT_FLAG: Row[] = [
  ['addFill', (a) => a.addFill(5, FILL, {}), 'POST', '/api/ib/runs/5/fills', FILL_BODY],
  ['addFill with no other fills', (a) => a.addFill(5, FILL, { alsoFills: [] }), 'POST', '/api/ib/runs/5/fills', FILL_BODY],
  ['addFill with rebookLater false', (a) => a.addFill(5, FILL, { rebookLater: false }), 'POST', '/api/ib/runs/5/fills', FILL_BODY],
  ['deleteFill', (a) => a.deleteFill(5, 12, {}), 'DELETE', '/api/ib/runs/5/fills/12', {}],
  ['addCorrection', (a) => a.addCorrection(5, SPLIT, { acceptEarlyLoss: false }), 'POST', '/api/ib/runs/5/corrections', SPLIT],
  ['enterSplit', (a) => a.enterSplit(5, RATIO), 'POST', '/api/ib/runs/5/splits', RATIO],
  ['removeSplit', (a) => a.removeSplit(5, '2026-12-08', {}), 'DELETE', '/api/ib/runs/5/splits/2026-12-08', {}],
  ['settleAsAssumed', (a) => a.settleAsAssumed(5, '2026-12-08', {}), 'POST', '/api/ib/runs/5/assumed', { through: '2026-12-08' }],
  ['confirmPending', (a) => a.confirmPending(5, ROW, undefined, {}), 'POST', '/api/ib/runs/5/pending/41/confirm', SEEN],
  ['confirmAllPending', (a) => a.confirmAllPending(5, { acceptEarlyLoss: false }), 'POST', '/api/ib/runs/5/pending/confirm-all', {}],
];

describe('the accept flags go into the body only when true; DELETE /fills sends them as its body', () => {
  for (const [label, call, method, url, body] of WITH_FLAG) {
    test(`${label}: sent when true`, async () => {
      const { calls, api } = recorder();
      await call(api);
      expect(calls[0]!.url).toBe(url);
      expect(calls[0]!.init?.method).toBe(method);
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    });
  }
  for (const [label, call, method, url, body] of WITHOUT_FLAG) {
    test(`${label}: left out when false or absent`, async () => {
      const { calls, api } = recorder();
      await call(api);
      expect(calls[0]!.url).toBe(url);
      expect(calls[0]!.init?.method).toBe(method);
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    });
  }
});

describe('an ApiError keeps the body of the refusal', () => {
  test('a 409 carries endsOn, seq and book', async () => {
    const { api } = recorder(409, CYCLE_ENDS_BODY);
    const err = await api.addFill(5, FILL).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const refusal = err as ApiError;
    expect([refusal.status, refusal.code]).toEqual([409, 'ib-cycle-ends']);
    expect(refusal.body).toEqual(CYCLE_ENDS_BODY);
  });

  test('an answer with no JSON body leaves an empty one', async () => {
    const http = async () => new Response('nope', { status: 502 });
    const { createIbApi } = await import('./api.ib');
    const err = await createIbApi(http, { getToken: () => null }).listRuns().catch((e: unknown) => e);
    expect((err as ApiError).code).toBe('http-502');
    expect((err as ApiError).body).toEqual({});
  });
});
