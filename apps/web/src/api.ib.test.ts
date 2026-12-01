import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { Http } from './api';
import { createIbApi, type IbApi } from './api.ib';
import type { IbCorrectionInput, IbSettingsDto } from './api.ib.types';
import { IB_PENDING_BY_LABEL } from './testing/ibPending';

function recorder(status = 200, body: unknown = { id: 4 }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
  };
  return { calls, api: createIbApi(http, { getToken: () => 't' }) };
}

const SETTINGS: IbSettingsDto = {
  splits: 40,
  poolCents: 1_000_000,
  volatilityPpm: 150_000,
  takeProfitPpm: 150_000,
  takeProfitType: 'normal',
  acceptancePpm: 300_000,
  firstBigPpm: 100_000,
  midBigPpm: 150_000,
  ladderCoverPpm: 300_000,
  ladderMaxRows: 30,
  compounding: false,
};
const FILL = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08', orderKind: 'main' } as const;
const FILL_BODY = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08', orderKind: 'main' };
// A fill of "Edit and book" carries no date: one that has a date is sent without it, and a blank fee is left out.
const SETTLE_FILL = { side: 'sell', shares: 2, price: '73.04', fee: '' } as const;
const SETTLE_BODY = { fills: [{ side: 'sell', shares: 2, price: '73.04' }, { side: 'buy', shares: 3, price: '71.80', fee: '0.50', orderKind: 'main' }] };
const PENDING = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' } as const;
const PENDING_BODY = { side: 'buy', shares: 3, price: '71.80', fee: '0.50', filledOn: '2026-12-08' };
const SPLIT: IbCorrectionInput = { kind: 'split', effectiveOn: '2026-12-08', note: 'reverse split' };
const RATIO = { effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 10 };
const FULL_CREATE = { name: 'R', ticker: 'SOXL', ...SETTINGS, costPpm: 700 };

type Row = [label: string, call: (api: IbApi) => Promise<unknown>, method: string | undefined, url: string, body?: unknown];

const ROWS: Row[] = [
  ['listRuns', (a) => a.listRuns(), undefined, '/api/ib/runs'],
  ['createRun', (a) => a.createRun({ name: 'R', ticker: 'soxl', poolCents: 1000 }), 'POST', '/api/ib/runs', { name: 'R', ticker: 'SOXL', poolCents: 1000 }],
  ['getRun', (a) => a.getRun(5), undefined, '/api/ib/runs/5'],
  ['setStatus', (a) => a.setStatus(5, 'paused'), 'PATCH', '/api/ib/runs/5', { status: 'paused' }],
  ['saveSettings', (a) => a.saveSettings(5, { ...SETTINGS, costPpm: 700 }), 'POST', '/api/ib/runs/5/settings', { ...SETTINGS, costPpm: 700 }],
  ['listCycles', (a) => a.listCycles(5), undefined, '/api/ib/runs/5/cycles'],
  ['listFills', (a) => a.listFills(5), undefined, '/api/ib/runs/5/fills'],
  ['addFill', (a) => a.addFill(5, FILL), 'POST', '/api/ib/runs/5/fills', FILL_BODY],
  ['updateFill', (a) => a.updateFill(5, 12, FILL), 'PUT', '/api/ib/runs/5/fills/12', FILL_BODY],
  ['deleteFill', (a) => a.deleteFill(5, 12), 'DELETE', '/api/ib/runs/5/fills/12', {}],
  ['listCorrections', (a) => a.listCorrections(5), undefined, '/api/ib/runs/5/corrections'],
  ['addCorrection', (a) => a.addCorrection(5, SPLIT), 'POST', '/api/ib/runs/5/corrections', SPLIT],
  ['removeCorrection', (a) => a.removeCorrection(5, 9), 'DELETE', '/api/ib/runs/5/corrections/9', {}],
  ['enterSplit', (a) => a.enterSplit(5, RATIO), 'POST', '/api/ib/runs/5/splits', RATIO],
  ['removeSplit', (a) => a.removeSplit(5, '2026-12-08'), 'DELETE', '/api/ib/runs/5/splits/2026-12-08', {}],
  ['listLog', (a) => a.listLog(5), undefined, '/api/ib/runs/5/log'],
  ['checkLog', (a) => a.checkLog(5, 21), undefined, '/api/ib/runs/5/log/21/check'],
  ['resend', (a) => a.resend(5, true), 'POST', '/api/ib/runs/5/resend', { send: true }],
  ['settleAsAssumed', (a) => a.settleAsAssumed(5, '2026-12-08'), 'POST', '/api/ib/runs/5/assumed', { through: '2026-12-08' }],
  ['settleByHand', (a) => a.settleByHand(5, '2026-12-08', [SETTLE_FILL, FILL]), 'PUT', '/api/ib/runs/5/assumed/2026-12-08', SETTLE_BODY],
  ['settleByHand with no fill', (a) => a.settleByHand(5, '2026-12-08', []), 'PUT', '/api/ib/runs/5/assumed/2026-12-08', { fills: [] }],
  ['listPending', (a) => a.listPending(5), undefined, '/api/ib/runs/5/pending'],
  ['updatePending', (a) => a.updatePending(5, 41, PENDING), 'PUT', '/api/ib/runs/5/pending/41', PENDING_BODY],
  ['confirmPending', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected']), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false } }],
  ['confirmPending of a marked row that matches no order', (a) => a.confirmPending(5, { ...IB_PENDING_BY_LABEL['not-expected'], id: 41, dupPrice: '600000' }), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'not-expected', kind: null, marked: true } }],
  ['confirmPending asked to keep the screenshot', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'], true), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false }, keepImage: true }],
  ['confirmPending asked not to keep it', (a) => a.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'], false), 'POST', '/api/ib/runs/5/pending/41/confirm', { seen: { label: 'as-expected', kind: 'main', marked: false } }],
  ['rejectPending', (a) => a.rejectPending(5, 41), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['rejectPending asked to keep the screenshot', (a) => a.rejectPending(5, 41, true), 'POST', '/api/ib/runs/5/pending/41/reject', { keepImage: true }],
  ['rejectPending asked not to keep it', (a) => a.rejectPending(5, 41, false), 'POST', '/api/ib/runs/5/pending/41/reject', {}],
  ['confirmAllPending', (a) => a.confirmAllPending(5), 'POST', '/api/ib/runs/5/pending/confirm-all', {}],
];

describe('IbApi verbs, URLs and bodies', () => {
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

  test('sends the bearer token', async () => {
    const { calls, api } = recorder();
    await api.listRuns();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('GETs resolve to the parsed body', async () => {
    const { api } = recorder(200, [{ id: 5 }]);
    await expect(api.listRuns()).resolves.toEqual([{ id: 5 }] as never);
  });
});

describe('IbApi log', () => {
  test('listLog sends before and limit when given', async () => {
    const { calls, api } = recorder(200, { entries: [], nextBefore: null });
    await api.listLog(3, 40, 20);
    expect(calls[0]!.url).toBe('/api/ib/runs/3/log?before=40&limit=20');
  });

  test('listLog without arguments requests no query', async () => {
    const { calls, api } = recorder(200, { entries: [], nextBefore: null });
    await api.listLog(3);
    expect(calls[0]!.url).toBe('/api/ib/runs/3/log');
  });

  test('listLog sends only the argument that is given', async () => {
    const { calls, api } = recorder(200, { entries: [], nextBefore: null });
    await api.listLog(3, undefined, 20);
    await api.listLog(3, 40);
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/3/log?limit=20', '/api/ib/runs/3/log?before=40']);
  });

  test('listLog resolves to the page', async () => {
    const page = { entries: [{ id: 9 }], nextBefore: 9 };
    const { api } = recorder(200, page);
    await expect(api.listLog(3)).resolves.toEqual(page as never);
  });

  test('resend posts { send: false } to save without sending, and resolves to the result', async () => {
    const { calls, api } = recorder(200, { logId: 8, sent: false });
    await expect(api.resend(3, false)).resolves.toEqual({ logId: 8, sent: false });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ send: false });
  });
});

describe('IbApi void methods', () => {
  test.each([
    ['setStatus', (a: IbApi) => a.setStatus(5, 'closed')],
    ['saveSettings', (a: IbApi) => a.saveSettings(5, { ...SETTINGS, costPpm: 700 })],
    ['updateFill', (a: IbApi) => a.updateFill(5, 12, FILL)],
    ['deleteFill', (a: IbApi) => a.deleteFill(5, 12)],
    ['removeCorrection', (a: IbApi) => a.removeCorrection(5, 9)],
    ['removeSplit', (a: IbApi) => a.removeSplit(5, '2026-12-08')],
  ])('%s resolves to undefined on a 204', async (_label, call) => {
    const { api } = recorder(204);
    await expect(call(api)).resolves.toBeUndefined();
  });

  test('setStatus resolves to undefined even when the server answers {ok:true}', async () => {
    const { api } = recorder(200, { ok: true });
    await expect(api.setStatus(5, 'paused')).resolves.toBeUndefined();
  });
});

describe('IbApi createRun', () => {
  test('trims the name and upper-cases the ticker', async () => {
    const { calls, api } = recorder();
    await api.createRun({ name: ' My run ', ticker: ' soxl ', poolCents: 1000 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ name: 'My run', ticker: 'SOXL', poolCents: 1000 });
  });

  test('a full input sends every key', async () => {
    const { calls, api } = recorder();
    await api.createRun(FULL_CREATE);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(FULL_CREATE);
  });

  test('false and 0 are still sent', async () => {
    const { calls, api } = recorder();
    await api.createRun({ name: 'R', ticker: 'T', poolCents: 1000, compounding: false, firstBigPpm: 0, ladderMaxRows: 0 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      name: 'R',
      ticker: 'T',
      poolCents: 1000,
      compounding: false,
      firstBigPpm: 0,
      ladderMaxRows: 0,
    });
  });

  test('resolves to the new id', async () => {
    const { api } = recorder(201, { id: 9 });
    await expect(api.createRun({ name: 'R', ticker: 'T', poolCents: 1000 })).resolves.toEqual({ id: 9 });
  });
});

describe('IbApi fill bodies', () => {
  test('omit the fee when undefined or blank, and the order kind when missing', async () => {
    const { calls, api } = recorder();
    const base = { side: 'sell', shares: 2, price: '71.81', filledOn: '2026-12-08' } as const;
    await api.addFill(5, { ...base, fee: '' });
    await api.addFill(5, base);
    await api.addFill(5, { ...base, fee: '0.10' });
    const bodies = calls.map((c) => JSON.parse(String(c.init?.body)) as Record<string, unknown>);
    expect(bodies[0]).toEqual(base);
    expect(bodies[1]).toEqual(base);
    expect(bodies[2]).toEqual({ ...base, fee: '0.10' });
  });
});

describe('IbApi corrections', () => {
  test.each<IbCorrectionInput>([
    { kind: 'split', effectiveOn: '2026-12-08' },
    { kind: 'manual', effectiveOn: '2026-12-08', shares: 10, avgPrice: '60.86', note: 'broker' },
    { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -2500 },
    { kind: 'none' },
    { kind: 'none', effectiveOn: '2026-12-08' },
  ])('sends the %o body as given', async (input) => {
    const { calls, api } = recorder(201, { id: 3 });
    await expect(api.addCorrection(5, input)).resolves.toEqual({ id: 3 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(input);
  });
});

describe('IbApi splits', () => {
  test('enterSplit resolves to the id of the run\'s answer and whether the ratio was applied', async () => {
    const { api } = recorder(201, { id: 3, applied: true });
    await expect(api.enterSplit(5, RATIO)).resolves.toEqual({ id: 3, applied: true });
    const kept = recorder(201, { id: 2, applied: false });
    await expect(kept.api.enterSplit(5, RATIO)).resolves.toEqual({ id: 2, applied: false });
  });

  test('a refused removal keeps its code', async () => {
    const { api } = recorder(422, { error: 'ib-split-in-use' });
    await expect(api.removeSplit(5, '2026-12-08')).rejects.toMatchObject({ status: 422, code: 'ib-split-in-use' });
  });
});

describe('IbApi assumed days', () => {
  test('settleAsAssumed resolves to what was booked and what was left', async () => {
    const result = { days: [{ date: '2026-12-07', fills: 2 }], left: [{ date: '2026-12-08', flag: 'no-close' }], fillIds: [31, 32], resent: true };
    const { api } = recorder(200, result);
    await expect(api.settleAsAssumed(5, '2026-12-08')).resolves.toEqual(result as never);
  });

  test('settleByHand resolves to the ids of the fills it booked', async () => {
    const { api } = recorder(201, { ids: [31, 32], resent: false });
    await expect(api.settleByHand(5, '2026-12-08', [SETTLE_FILL, FILL])).resolves.toEqual({ ids: [31, 32], resent: false });
  });

  test('a refused settle keeps its code', async () => {
    const { api } = recorder(422, { error: 'ib-settle-flagged-first' });
    await expect(api.settleAsAssumed(5, '2026-12-08')).rejects.toMatchObject({ status: 422, code: 'ib-settle-flagged-first' });
    await expect(api.settleByHand(5, '2026-12-08', [])).rejects.toMatchObject({ status: 422, code: 'ib-settle-flagged-first' });
  });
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
    const one = recorder(201, { fillId: 31, resent: true });
    await expect(one.api.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'])).resolves.toEqual({ fillId: 31, resent: true });
    const all = { confirmed: 2, refused: [{ id: 7, error: 'ib-settle-first' }], skippedDuplicates: 1, skippedUndated: 0, skippedLabel: 3, resent: false };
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

  test('a row that reads otherwise than the page showed keeps its code', async () => {
    const { api } = recorder(409, { error: 'ib-pending-changed' });
    await expect(api.confirmPending(5, IB_PENDING_BY_LABEL['as-expected'])).rejects.toMatchObject({ status: 409, code: 'ib-pending-changed' });
  });
});

describe('IbApi failures', () => {
  test('a 409 ib-name-taken becomes an ApiError with its code', async () => {
    const { api } = recorder(409, { error: 'ib-name-taken' });
    await expect(api.createRun({ name: 'R', ticker: 'T', poolCents: 1000 })).rejects.toMatchObject({ status: 409, code: 'ib-name-taken' });
    await expect(api.createRun({ name: 'R', ticker: 'T', poolCents: 1000 })).rejects.toBeInstanceOf(ApiError);
  });

  test('a 409 ib-nothing-to-send on resend keeps its code', async () => {
    const { api } = recorder(409, { error: 'ib-nothing-to-send' });
    await expect(api.resend(5, true)).rejects.toMatchObject({ status: 409, code: 'ib-nothing-to-send' });
  });

  test('a fetch that throws becomes a NetworkError', async () => {
    const api = createIbApi(() => Promise.reject(new TypeError('Failed to fetch')), { getToken: () => null });
    await expect(api.listRuns()).rejects.toBeInstanceOf(NetworkError);
  });
});
