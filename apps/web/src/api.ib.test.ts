import { describe, expect, test } from 'bun:test';

import type { IbApi } from './api.ib';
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

  test('createRun sends brokerAccountId only when given', async () => {
    const { calls, api } = recorder();
    await api.createRun({ name: 'R', ticker: 'T', poolCents: 1000, brokerAccountId: 3 });
    await api.createRun({ name: 'R', ticker: 'T', poolCents: 1000 });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ name: 'R', ticker: 'T', poolCents: 1000, brokerAccountId: 3 });
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ name: 'R', ticker: 'T', poolCents: 1000 });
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
