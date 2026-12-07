import { describe, expect, test } from 'bun:test';

import type { IbApi } from './api.ib';
import type { IbPendingDto } from './api.ib.pending.types';
import { recorder } from './testing/ibApiRecorder';
import { IB_PENDING_BY_LABEL } from './testing/ibPending';

const PENDING = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' } as const;
const QUARTER: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], orderKind: 'quarter', bookKind: 'quarter' };
const PENDING_BODY = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' };

type Row = [label: string, call: (api: IbApi) => Promise<unknown>, method: string | undefined, url: string, body?: unknown];

const ROWS: Row[] = [
  ['listPending', (a) => a.listPending(5), undefined, '/api/ib/runs/5/pending'],
  ['updatePending', (a) => a.updatePending(5, 41, PENDING), 'PUT', '/api/ib/runs/5/pending/41', PENDING_BODY],
  ['confirmPending', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected']), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false } }],
  ['confirmPending of a marked row that matches no order', (a) => a.confirmPending(5, { ...IB_PENDING_BY_LABEL['not-expected'], id: 41, dupPrice: '600000' }), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'not-expected', kind: null, marked: true } }],
  ['confirmPending asked to keep the screenshot', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'], true), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false }, keepImage: true }],
  ['confirmPending asked not to keep it', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'], false), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false } }],
  ['updatePending with a saved order kind', (a) => a.updatePending(5, 41, { ...PENDING, orderKind: 'quarter' }), 'PUT', '/api/ib/runs/5/pending/41', { ...PENDING_BODY, orderKind: 'quarter' }],
  ['updatePending with the kind cleared', (a) => a.updatePending(5, 41, { ...PENDING, orderKind: null }), 'PUT', '/api/ib/runs/5/pending/41', { ...PENDING_BODY, orderKind: null }],
  ['confirmPending sends seen.kind from bookKind: the saved kind wins over the matched order', (a) => a.confirmPending(5, QUARTER), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'quarter', marked: false } }],
  ['confirmPending sends no kind for a row that books none, whatever order it matches', (a) => a.confirmPending(5, { ...IB_PENDING_BY_LABEL['as-expected'], bookKind: null }), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: null, marked: false } }],
  ['undoSettle', (a) => a.undoSettle(5, 12), 'DELETE', '/api/ib/runs/5/settles/12', {}],
  ['rejectPending', (a) => a.rejectPending(5, 41), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['rejectPending asked to keep the screenshot', (a) => a.rejectPending(5, 41, true), 'POST', '/api/ib/runs/5/pending/41/reject', { keepImage: true }],
  ['rejectPending asked not to keep it', (a) => a.rejectPending(5, 41, false), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['confirmAllPending', (a) => a.confirmAllPending(5), 'POST', '/api/ib/runs/5/pending/confirm-all', {}],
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

  test('the list, the confirm and the confirm all resolve to what the server answers', async () => {
    const rows = recorder(200, [{ id: 41, label: 'as-expected' }]);
    await expect(rows.api.listPending(5)).resolves.toEqual([{ id: 41, label: 'as-expected' }] as never);
    const one = recorder(201, { fillId: 31, resent: true, delivered: true });
    await expect(one.api.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'])).resolves.toEqual({ fillId: 31, resent: true, delivered: true });
    const all = { confirmed: 2, refused: [{ id: 7, error: 'ib-settle-first' }], skippedDuplicates: 1, skippedUndated: 0, skippedLabel: 3, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null, resent: false, delivered: false };
    const done = recorder(200, all);
    await expect(done.api.confirmAllPending(5)).resolves.toEqual(all);
  });

  test('edit and reject resolve to undefined on a 204', async () => {
    const { api } = recorder(204);
    await expect(api.updatePending(5, 41, PENDING)).resolves.toBeUndefined();
    await expect(api.rejectPending(5, 41)).resolves.toBeUndefined();
  });

  test('a row that no longer waits keeps its code', async () => {
    const { api } = recorder(409, { error: 'ib-not-pending' });
    await expect(api.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'])).rejects.toMatchObject({ status: 409, code: 'ib-not-pending' });
    await expect(api.rejectPending(5, 41)).rejects.toMatchObject({ status: 409, code: 'ib-not-pending' });
  });

  test('undoSettle resolves to what the server answers and keeps a refusal\'s code', async () => {
    const answer = { days: ['2026-12-07'], fills: 2, resent: true, delivered: true };
    await expect(recorder(200, answer).api.undoSettle(5, 12)).resolves.toEqual(answer);
    await expect(recorder(409, { error: 'ib-settle-has-later' }).api.undoSettle(5, 12)).rejects.toMatchObject({ status: 409, code: 'ib-settle-has-later' });
    await expect(recorder(422, { error: 'ib-undo-ends-cycle' }).api.undoSettle(5, 12)).rejects.toMatchObject({ status: 422, code: 'ib-undo-ends-cycle' });
  });

  test('a row that reads otherwise than the page showed keeps its code', async () => {
    const { api } = recorder(409, { error: 'ib-pending-changed' });
    await expect(api.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'])).rejects.toMatchObject({ status: 409, code: 'ib-pending-changed' });
  });
});
