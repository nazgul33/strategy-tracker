import { describe, expect, test } from 'bun:test';

import type { IbApi } from './api.ib';
import type { PressBodyWire } from './api.pendingview.types';
import { recorder } from './testing/ibApiRecorder';

const PENDING = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' } as const;
const PENDING_BODY = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' };
/** A press of two days: a screenshot day that books, deletes and keeps, and an assumed day settled with two orders filled. */
const PRESS: PressBodyWire = {
  groups: [
    { day: '2026-12-07', side: null, version: 'a1b2c3d4e5f60718', take: [{ key: 'L41' }], delete: ['R12'], settle: null, keep: ['L41'] },
    { day: '2026-12-09', side: null, version: 'b2c3d4e5f6071829', take: [], delete: [], settle: { filled: [0, 1] }, keep: [] },
  ],
};
const ACCEPT = { day: '2026-12-07', acceptCycleEnd: 'tok', acceptEarlyLoss: true, rebookLater: true };

type Row = [label: string, call: (api: IbApi) => Promise<unknown>, method: string | undefined, url: string, body?: unknown];

const ROWS: Row[] = [
  ['updatePending', (a) => a.updatePending(5, 41, PENDING), 'PUT', '/api/ib/runs/5/pending/41', PENDING_BODY],
  ['updatePending with a saved order kind', (a) => a.updatePending(5, 41, { ...PENDING, orderKind: 'quarter' }), 'PUT', '/api/ib/runs/5/pending/41', { ...PENDING_BODY, orderKind: 'quarter' }],
  ['updatePending with the kind cleared', (a) => a.updatePending(5, 41, { ...PENDING, orderKind: null }), 'PUT', '/api/ib/runs/5/pending/41', { ...PENDING_BODY, orderKind: null }],
  ['undoSettle', (a) => a.undoSettle(5, 12), 'DELETE', '/api/ib/runs/5/settles/12', {}],
  ['rejectPending', (a) => a.rejectPending(5, 41), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['rejectPending asked to keep the screenshot', (a) => a.rejectPending(5, 41, true), 'POST', '/api/ib/runs/5/pending/41/reject', { keepImage: true }],
  ['rejectPending asked not to keep it', (a) => a.rejectPending(5, 41, false), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['pendingView GETs /api/ib/runs/7/pending/view', (a) => a.pendingView(7), undefined, '/api/ib/runs/7/pending/view'],
  ['confirmChecked POSTs the body', (a) => a.confirmChecked(7, PRESS), 'POST', '/api/ib/runs/7/pending/confirm-checked', PRESS],
  ['confirmChecked POSTs the accept of an ask with the body', (a) => a.confirmChecked(7, { ...PRESS, accept: ACCEPT }), 'POST', '/api/ib/runs/7/pending/confirm-checked', { ...PRESS, accept: ACCEPT }],
];

describe('IbApi pending verbs, URLs and bodies', () => {
  for (const [label, call, method, url, body] of ROWS) {
    test(label, async () => {
      const { calls, api } = recorder();
      await call(api);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(url);
      expect(calls[0]!.init?.method).toBe(method);
      if (body === undefined) expect(calls[0]!.init?.body).toBeUndefined();
      else expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    });
  }
});

describe('IbApi waiting screenshot fills', () => {
  test('updatePending sends the fee only when one is given', async () => {
    const { calls, api } = recorder(204);
    const base = { side: 'sell', shares: 2, price: '71.81', filledOn: '2026-12-08' } as const;
    await api.updatePending(5, 41, { ...base, fee: '' });
    await api.updatePending(5, 41, base);
    await api.updatePending(5, 41, { ...base, fee: '0.10' });
    const bodies = calls.map((c) => JSON.parse(String(c.init?.body)) as Record<string, unknown>);
    expect(bodies).toEqual([base, base, { ...base, fee: '0.10' }]);
  });

  test('undoSettle resolves to what the server answers and keeps a refusal\'s code', async () => {
    const answer = { days: ['2026-12-07'], fills: 2, resent: true, delivered: true };
    await expect(recorder(200, answer).api.undoSettle(5, 12)).resolves.toEqual(answer);
    await expect(recorder(409, { error: 'ib-settle-has-later' }).api.undoSettle(5, 12)).rejects.toMatchObject({ status: 409, code: 'ib-settle-has-later' });
    await expect(recorder(422, { error: 'ib-undo-ends-cycle' }).api.undoSettle(5, 12)).rejects.toMatchObject({ status: 422, code: 'ib-undo-ends-cycle' });
  });
});
