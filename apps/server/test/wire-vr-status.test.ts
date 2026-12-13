import { describe, expect, test } from 'bun:test';
import { parseUsd } from '@st/core';
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing';
import type { OrderRecord } from '../src/domain/repo-types';
import { vrOrdersBlocks } from '../src/wire/vr-status';
import { TODAY, vrWorld } from './run-split-answer-fixture';
import { logged } from './split-notice-fixture';
import { activeRun, makeCapture } from './wire-capture-fakes';

type Harness = ReturnType<typeof makeCapture>;

// Reference VR run: 177 shares, Pool $800.00, cycle 1 from 2026-11-02 with V $9350.00.
async function seedVr(h: Harness, n = 0): Promise<number> {
  const runId = await h.repos.vrRunRepo.create({
    ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: n === 0 ? 'Q' : `Q${n}`, costPpm: 0, initialVCents: 935000, openingCashCents: 965000, openedOn: '2026-10-30',
  });
  await h.repos.vrFillRepo.insert({ runId, side: 'buy', shares: 177, price: 500_000n, fee: 0, filledOn: '2026-10-30', source: 'manual' });
  await h.repos.vrCycleRepo.open(
    {
      runId, seq: 1, scheduledStart: '2026-11-02', startDate: '2026-11-02', vCents: 935000, bandMinCents: 794750, bandMaxCents: 1075250,
      openShares: 177, openPoolCents: 80000, buyBudgetCents: 40000, buyLot: 3, sellLot: 2,
      prevClose: null, evalCents: null, poolBeforeCents: null, g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0,
    },
    null,
  );
  return runId;
}

const VR_STATUS = 'VR run #100001 TQQQ\nShares: 177  Pool: $800.00\nV: $9350.00  Band: $7947.50 – $10752.50';
const VR_ORDERS = [
  'VR run #100001 TQQQ',
  'Buy 3 rungs, 3 sh each:',
  '$44.90  $44.15  $43.42',
  'Sell 22 rungs, 2 sh each:',
  '$60.75  $61.45  $62.16  $62.89  $63.63',
  '$64.39  $65.17  $65.97  $66.79  $67.63',
  '$68.49  $69.38  $70.28  $71.21  $72.17',
  '$73.15  $74.16  $75.20  $76.26  $77.36',
  '$78.49  $79.65',
].join('\n');

const mrOrder: OrderRecord = {
  id: 1, runId: 1, bucketIdx: 0, kind: 'buy_loc', limitPrice: parseUsd('170.00'), shares: 10, tradeDate: '2026-11-10',
  status: 'open', skipReason: null, cancelReason: null, reportedAt: null,
};

describe('VR blocks in /status', () => {
  test('after the MR blocks, which are unchanged', async () => {
    const plain = makeCapture({ runs: [activeRun(1, 'NVDA')] });
    await plain.handlers.onStatus('777');
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')] });
    await seedVr(h);
    await h.handlers.onStatus('777');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.text).toBe(plain.sent[0]!.text + '\n\n' + VR_STATUS);
  });

  test('with only a VR run it is the VR block, not the no-runs text', async () => {
    const h = makeCapture({ runs: [] });
    await seedVr(h);
    await h.handlers.onStatus('777');
    expect(h.sent[0]!.text).toBe(VR_STATUS);
  });

  test('a VR run without a cycle shows no V', async () => {
    const h = makeCapture({ runs: [] });
    await h.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'Q', costPpm: 0, initialVCents: 500000, openingCashCents: 1000000, openedOn: '2026-10-30' });
    await h.handlers.onStatus('777');
    expect(h.sent[0]!.text).toBe('VR run #100001 TQQQ\nShares: 0  Pool: $10000.00\nNo cycle yet');
  });

  test('/status lists a paused run with its marker', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrRunRepo.updateStatus(id, 'paused');
    await h.handlers.onStatus('777');
    expect(h.sent[0]!.text).toBe(VR_STATUS.replace('TQQQ\n', 'TQQQ\nPaused.\n'));
  });

  test('/status shows the waiting count', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    const row = { runId: id, captureId: 9, side: 'buy' as const, shares: 1, price: 10_000n, fee: 0, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null };
    await h.repos.vrPendingRepo.insertMany([row, row]);
    await h.handlers.onStatus('777');
    expect(h.sent[0]!.text).toBe(VR_STATUS + '\nFills waiting to be confirmed: 2');
    const quiet = makeCapture({ runs: [] });
    await seedVr(quiet);
    await quiet.handlers.onStatus('777');
    expect(quiet.sent[0]!.text).not.toContain('waiting');
  });

  test('a closed run adds no block to either command', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrRunRepo.updateStatus(id, 'closed');
    await h.handlers.onStatus('777');
    await h.handlers.onOrders('777');
    expect(h.sent.map((m) => m.text)).toEqual(['No runs yet — start one from the web app.', 'No orders due on 2026-11-10.']);
  });

  test('Korean', async () => {
    const h = makeCapture({ runs: [], lang: 'ko' });
    await seedVr(h);
    await h.handlers.onStatus('777');
    expect(h.sent[0]!.text).toBe('VR 런 #100001 TQQQ\n보유: 177주  Pool: $800.00\nV: $9350.00  밴드: $7947.50 – $10752.50');
  });
});

describe('VR blocks in /orders', () => {
  test('after the MR orders', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')] });
    await seedVr(h);
    h.repos.orderRepo.listOpenForDate = async () => [mrOrder];
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe('Run #1 NVDA\n#1 buy_loc 10 sh @ $170.00\n\n' + VR_ORDERS);
  });

  test('with only a VR run it is the VR block', async () => {
    const h = makeCapture({ runs: [] });
    await seedVr(h);
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe(VR_ORDERS);
  });

  test('a VR run without a cycle adds nothing, so the no-orders text stays', async () => {
    const h = makeCapture({ runs: [] });
    await h.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'Q', costPpm: 0, initialVCents: 500000, openingCashCents: 1000000, openedOn: '2026-10-30' });
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe('No orders due on 2026-11-10.');
  });

  test('a run that holds no shares and has no stored close has nothing to list', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrFillRepo.insert({ runId: id, side: 'sell', shares: 177, price: 500_000n, fee: 0, filledOn: '2026-11-03', source: 'manual' });
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe('No orders due on 2026-11-10.');
  });

  test('/orders shows the buy instruction of a run with no shares', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrFillRepo.insert({ runId: id, side: 'sell', shares: 177, price: 500_000n, fee: 0, filledOn: '2026-11-03', source: 'manual' });
    h.repos.priceHistoryRepo.listForTicker = async () => [{ tradeDate: '2026-11-09', close: 500_000n, high: null }];
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe('VR run #100001 TQQQ\nBuy 187 sh (target $9350.00 ÷ last close). Order type is your choice.');
  });

  test('/orders fails closed: a hold that cannot be read counts as held, and a no-share run gets no buy line', async () => {
    const w = await vrWorld();
    await w.f.repos.vrCycleRepo.open(
      {
        runId: w.runId, seq: 1, scheduledStart: '2026-11-02', startDate: '2026-11-02', vCents: 935000, bandMinCents: 794750, bandMaxCents: 1075250,
        openShares: 45, openPoolCents: 1_000_000, buyBudgetCents: 40000, buyLot: 3, sellLot: 2,
        prevClose: null, evalCents: null, poolBeforeCents: null, g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0,
      },
      null,
    );
    w.f.repos.splitCalendarRepo.listForTicker = async () => { throw new Error('db-down') };
    const held = 'Held for a split: answer it on the run page before using these orders.';
    const errors = await logged(async () => {
      const [rungs] = await vrOrdersBlocks(w.f.repos, 'en', '2026-12-07');
      expect(rungs!.split('\n').slice(0, 2)).toEqual([`VR run #${w.runId} SOXL`, held]);
      const empty = await vrWorld(undefined, 0);
      empty.f.repos.splitCalendarRepo.listForTicker = async () => { throw new Error('db-down') };
      const [none] = await vrOrdersBlocks(empty.f.repos, 'en', '2026-12-07');
      expect(none).toBe(`VR run #${empty.runId} SOXL\n${held}`);
    });
    expect(errors).toHaveLength(2);
  });

  test('/orders reads the run\'s split answers once', async () => {
    const w = await vrWorld();
    const read = w.f.repos.runSplitRepo.listForRun.bind(w.f.repos.runSplitRepo);
    let reads = 0;
    w.f.repos.runSplitRepo.listForRun = async (id) => { reads++; return read(id) };
    await vrOrdersBlocks(w.f.repos, 'en', TODAY);
    expect(reads).toBe(1);
  });

  test('/orders marks a held run', async () => {
    const w = await vrWorld();
    await w.f.repos.vrCycleRepo.open(
      {
        runId: w.runId, seq: 1, scheduledStart: '2026-11-02', startDate: '2026-11-02', vCents: 935000, bandMinCents: 794750, bandMaxCents: 1075250,
        openShares: 45, openPoolCents: 1_000_000, buyBudgetCents: 40000, buyLot: 3, sellLot: 2,
        prevClose: null, evalCents: null, poolBeforeCents: null, g: 10, formula: 'skill', depositCents: 0, vKept: false, openFillId: 0,
      },
      null,
    );
    const [block] = await vrOrdersBlocks(w.f.repos, 'en', TODAY);
    const lines = block!.split('\n');
    expect(lines.slice(0, 2)).toEqual([`VR run #${w.runId} SOXL`, 'Held for a split: answer it on the run page before using these orders.']);
    expect(lines[2]).toStartWith('Sell');
    const [free] = await vrOrdersBlocks(w.f.repos, 'en', '2026-12-07');
    expect(free).not.toContain('Held for a split');
  });

  test('a partial fill in the cycle makes the buy side list each rung', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrFillRepo.insert({ runId: id, side: 'buy', shares: 1, price: 450_000n, fee: 0, filledOn: '2026-11-05', source: 'manual' });
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toContain('Buy 3 rungs:\n2 sh @ $44.90\n3 sh @ $44.15\n3 sh @ $43.42\n');
  });

  test('a paused run is left out', async () => {
    const h = makeCapture({ runs: [] });
    const id = await seedVr(h);
    await h.repos.vrRunRepo.updateStatus(id, 'paused');
    await h.handlers.onOrders('777');
    expect(h.sent[0]!.text).toBe('No orders due on 2026-11-10.');
  });
});

describe('long replies', () => {
  const manyRuns = async (count: number) => {
    const h = makeCapture({ runs: [] });
    for (let i = 0; i < count; i++) await seedVr(h, i);
    return h;
  };
  const blocksOf = (h: Harness) => h.sent.flatMap((m) => m.text.split('\n\n'));

  test('/orders with many VR runs goes out in several messages, split only between blocks', async () => {
    const h = await manyRuns(20);
    await h.handlers.onOrders('777');
    expect(h.sent.length).toBeGreaterThan(1);
    for (const m of h.sent) expect(m.text.length).toBeLessThanOrEqual(4000);
    expect(blocksOf(h)).toHaveLength(20);
    for (const b of blocksOf(h)) expect(b).toStartWith('VR run #');
    expect(blocksOf(h).map((b) => b.split('\n')[0])).toEqual(Array.from({ length: 20 }, (_, i) => `VR run #${100001 + i} TQQQ`));
    for (const b of blocksOf(h)) expect(b.endsWith('$78.49  $79.65')).toBe(true);
  });

  test('/status with many VR runs goes out in several messages, split only between blocks', async () => {
    const h = await manyRuns(60);
    await h.handlers.onStatus('777');
    expect(h.sent.length).toBeGreaterThan(1);
    for (const m of h.sent) expect(m.text.length).toBeLessThanOrEqual(4000);
    expect(blocksOf(h)).toHaveLength(60);
    for (const b of blocksOf(h)) expect(b.split('\n')).toHaveLength(3);
  });

  test('a reply that fits stays one message, joined by a blank line', async () => {
    const h = await manyRuns(3);
    await h.handlers.onStatus('777');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.text.split('\n\n')).toHaveLength(3);
  });
});
