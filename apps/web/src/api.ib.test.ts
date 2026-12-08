import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import { createIbApi, type IbApi } from './api.ib';
import type { IbCorrectionInput, IbSettingsDto } from './api.ib.types';
import { recorder } from './testing/ibApiRecorder';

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
const SPLIT: IbCorrectionInput = { kind: 'split', effectiveOn: '2026-12-08', note: 'reverse split' };
const MANUAL_CASH: IbCorrectionInput = { kind: 'manual', effectiveOn: '2026-12-08', shares: 0, avgPrice: '0', amountCents: 1234 };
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
  ['enterSplit replacing an answer', (a) => a.enterSplit(5, { ...RATIO, replaceAnswer: 4 }, { acceptCycleEnd: '0123456789ab' }), 'POST', '/api/ib/runs/5/splits', { ...RATIO, replaceAnswer: 4, acceptCycleEnd: '0123456789ab' }],
  ['mergeSplit merge', (a) => a.mergeSplit(5, '2026-12-08', 'merge'), 'POST', '/api/ib/runs/5/splits/2026-12-08/merge', { action: 'merge' }],
  ['mergeSplit apart', (a) => a.mergeSplit(5, '2026-12-08', 'apart', { acceptCycleEnd: '0123456789ab' }), 'POST', '/api/ib/runs/5/splits/2026-12-08/merge', { action: 'apart', acceptCycleEnd: '0123456789ab' }],
  ['addCorrection manual with cash', (a) => a.addCorrection(5, MANUAL_CASH), 'POST', '/api/ib/runs/5/corrections', MANUAL_CASH],
  ['removeSplit', (a) => a.removeSplit(5, '2026-12-08'), 'DELETE', '/api/ib/runs/5/splits/2026-12-08', {}],
  ['takeBackReverseChange', (a) => a.takeBackReverseChange(5, '2027-03-15'), 'DELETE', '/api/ib/runs/5/reverse-changes/2027-03-15', {}],
  ['cycleDays', (a) => a.cycleDays(5, 2, 10), undefined, '/api/ib/runs/5/cycles/2/days?offset=10'],
  ['cycleDays with a limit', (a) => a.cycleDays(5, 2, 0, 10), undefined, '/api/ib/runs/5/cycles/2/days?offset=0&limit=10'],
  ['cycleDay', (a) => a.cycleDay(5, 2, '2026-12-01'), undefined, '/api/ib/runs/5/cycles/2/days/2026-12-01'],
  ['checkLog', (a) => a.checkLog(5, 21), undefined, '/api/ib/runs/5/log/21/check'],
  ['resend', (a) => a.resend(5), 'POST', '/api/ib/runs/5/resend', {}],
  ['fetchReference', (a) => a.fetchReference(5), 'POST', '/api/ib/runs/5/reference', {}],
  ['settleAsAssumed', (a) => a.settleAsAssumed(5, '2026-12-08'), 'POST', '/api/ib/runs/5/assumed', { through: '2026-12-08' }],
  ['settleByHand', (a) => a.settleByHand(5, '2026-12-08', [SETTLE_FILL, FILL]), 'PUT', '/api/ib/runs/5/assumed/2026-12-08', SETTLE_BODY],
  ['settleByHand with no fill', (a) => a.settleByHand(5, '2026-12-08', []), 'PUT', '/api/ib/runs/5/assumed/2026-12-08', { fills: [] }],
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
  test('the daily log has no list of its own any more', () => {
    const { api } = recorder();
    expect('listLog' in api).toBe(false);
  });

  test('cycleDays resolves to the page', async () => {
    const page = { days: [{ date: '2026-12-01' }], total: 1 };
    const { api } = recorder(200, page);
    await expect(api.cycleDays(3, 1, 0)).resolves.toEqual(page as never);
  });

  test('resend resolves to the result', async () => {
    const { api } = recorder(200, { logId: 8, sent: false, delivered: false });
    await expect(api.resend(3)).resolves.toEqual({ logId: 8, sent: false, delivered: false });
  });

  test('fetchReference resolves to the outcome', async () => {
    const { api } = recorder(200, { outcome: 'stored', resent: true, delivered: false });
    await expect(api.fetchReference(3)).resolves.toEqual({ outcome: 'stored', resent: true, delivered: false });
  });
});

describe('IbApi reverse threshold', () => {
  const SAVE = { ...SETTINGS, costPpm: 700 };

  test('checkSettings posts the whole body to /settings/check and resolves to the answer', async () => {
    const answer = { flip: 'enters', deferrable: true, date: '2026-12-08', t: '17.500', reverseDay: 0, aboveTenths: 174 };
    const { calls, api } = recorder(200, answer);
    await expect(api.checkSettings(5, SAVE)).resolves.toEqual(answer as never);
    expect(calls[0]!.url).toBe('/api/ib/runs/5/settings/check');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(SAVE);
  });

  test('saveSettings sends a cleared threshold as null and the choice as reverseFrom', async () => {
    const { calls, api } = recorder(204);
    await api.saveSettings(5, { ...SAVE, reverseAboveTenths: null }, 'next');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ ...SAVE, reverseAboveTenths: null, reverseFrom: 'next' });
  });

  test('saveSettings sends neither key when they are not given', async () => {
    const { calls, api } = recorder(204);
    await api.saveSettings(5, SAVE);
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect('reverseAboveTenths' in body).toBe(false);
    expect('reverseFrom' in body).toBe(false);
  });

  test('saveSettings resolves { resent } on a 200 and undefined on a 204', async () => {
    await expect(recorder(200, { resent: true, delivered: true }).api.saveSettings(5, SAVE, 'now')).resolves.toEqual({ resent: true, delivered: true });
    await expect(recorder(204).api.saveSettings(5, SAVE, 'now')).resolves.toBeUndefined();
  });

  test('createRun sends the threshold when given', async () => {
    const { calls, api } = recorder();
    await api.createRun({ name: 'R', ticker: 'SOXL', poolCents: 1000, reverseAboveTenths: 174 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ name: 'R', ticker: 'SOXL', poolCents: 1000, reverseAboveTenths: 174 });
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
    ['takeBackReverseChange', (a: IbApi) => a.takeBackReverseChange(5, '2027-03-15')],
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
    { kind: 'cash', amountCents: -2500 },
    { kind: 'none' },
    { kind: 'none', effectiveOn: '2026-12-08' },
  ])('sends the %o body as given', async (input) => {
    const { calls, api } = recorder(201, { id: 3 });
    await expect(api.addCorrection(5, input)).resolves.toEqual({ id: 3 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(input);
  });
});

describe('IbApi splits', () => {
  test('enterSplit resolves to the id, applied true and the answer it replaced', async () => {
    const { api } = recorder(201, { id: 3, applied: true, replaced: null });
    await expect(api.enterSplit(5, RATIO)).resolves.toEqual({ id: 3, applied: true, replaced: null });
    const replacing = recorder(201, { id: 2, applied: true, replaced: 1 });
    await expect(replacing.api.enterSplit(5, RATIO)).resolves.toEqual({ id: 2, applied: true, replaced: 1 });
  });

  test('an entry on an answered day is refused with the answer it would replace', async () => {
    const answer = { id: 4, kind: 'none', effectiveOn: '2026-12-08', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null };
    const { api } = recorder(409, { error: 'ib-split-answer-exists', answer });
    await expect(api.enterSplit(5, RATIO)).rejects.toMatchObject({ status: 409, code: 'ib-split-answer-exists', body: { answer } });
  });

  test('mergeSplit resolves with nothing and keeps the refusal code of a pair that is gone', async () => {
    const ok = recorder(204);
    await expect(ok.api.mergeSplit(5, '2026-12-08', 'merge')).resolves.toBeUndefined();
    const gone = recorder(409, { error: 'ib-split-no-pair' });
    await expect(gone.api.mergeSplit(5, '2026-12-08', 'apart')).rejects.toMatchObject({ status: 409, code: 'ib-split-no-pair' });
  });

  test('a refused removal keeps its code', async () => {
    const { api } = recorder(422, { error: 'ib-split-in-use' });
    await expect(api.removeSplit(5, '2026-12-08')).rejects.toMatchObject({ status: 422, code: 'ib-split-in-use' });
  });
});

describe('IbApi assumed days', () => {
  test('settleAsAssumed resolves to what was booked and what was left', async () => {
    const result = { days: [{ date: '2026-12-07', fills: 2 }], left: [{ date: '2026-12-08', flag: 'no-close' }], fillIds: [31, 32], resent: true, delivered: false };
    const { api } = recorder(200, result);
    await expect(api.settleAsAssumed(5, '2026-12-08')).resolves.toEqual(result as never);
  });

  test('settleByHand resolves to the ids of the fills it booked', async () => {
    const { api } = recorder(201, { ids: [31, 32], resent: false, delivered: false });
    await expect(api.settleByHand(5, '2026-12-08', [SETTLE_FILL, FILL])).resolves.toEqual({ ids: [31, 32], resent: false, delivered: false });
  });

  test('a refused settle keeps its code', async () => {
    const { api } = recorder(422, { error: 'ib-settle-flagged-first' });
    await expect(api.settleAsAssumed(5, '2026-12-08')).rejects.toMatchObject({ status: 422, code: 'ib-settle-flagged-first' });
    await expect(api.settleByHand(5, '2026-12-08', [])).rejects.toMatchObject({ status: 422, code: 'ib-settle-flagged-first' });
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
    await expect(api.resend(5)).rejects.toMatchObject({ status: 409, code: 'ib-nothing-to-send' });
  });

  test('a fetch that throws becomes a NetworkError', async () => {
    const api = createIbApi(() => Promise.reject(new TypeError('Failed to fetch')), { getToken: () => null });
    await expect(api.listRuns()).rejects.toBeInstanceOf(NetworkError);
  });
});
