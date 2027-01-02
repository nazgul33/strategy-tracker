// A database as the code before migration 0061 left it (`336256a1~1`), in plain SQL on the schema of 0000 to 0060. The old server ran until the
// deploy on Tuesday 2027-02-16; a 2-for-1 split of Wednesday 2027-02-10 met several runs in the ways a run can meet one. Each run has a
// ticker of its own, named in `RUNS`. Of the logs of the deploy's morning only `ibSent`'s is here, and the held IB runs have no `paused` log row.
import { emptyState, parseUsd, type RunState } from '@st/core'
import { isTradingDay } from '@st/calendar'
import { parseState, serializeState } from '../src/domain/mr/state-json'
import type { ScratchDb } from './scratch-db-fixture'

export const SPLIT_ON = '2027-02-10'
/** The day of the deploy: its first start is at 08:00 New York, after the old server sent the day's IB orders at 04:30. */
export const DEPLOY_DAY = '2027-02-16'
/** A split the owner entered himself before the deploy. */
export const OWNER_ON = '2027-02-08'

export const RUNS = {
  // mean reversion and VR with an unanswered split
  mrAsked: { id: 1, ticker: 'MRA' }, vrDue: { id: 2, ticker: 'VRD' }, vrUnasked: { id: 3, ticker: 'VRU' },
  // answered: confirmed, "no split", and "no split" from the run page before any question was sent
  mrConfirmed: { id: 4, ticker: 'MRC' }, vrDenied: { id: 5, ticker: 'VRX' }, mrDenied: { id: 6, ticker: 'MRX' },
  // Infinite Buying held for a suspected split, and one that went on over a recorded split on its assumed ratio
  ibPremarket: { id: 7, ticker: 'IBH' }, ibMissing: { id: 8, ticker: 'IBM' }, ibCarried: { id: 9, ticker: 'IBA' },
  // Infinite Buying with sent days, the day of the deploy among them
  ibSent: { id: 10, ticker: 'IBS' },
  // a split he entered, counted by an IB and an MR run
  ibOwner: { id: 11, ticker: 'OWN' }, mrOwner: { id: 12, ticker: 'OWM' },
  // none of these
  mrPlain: { id: 13, ticker: 'PLM' }, vrPlain: { id: 14, ticker: 'PLV' },
} as const

/** What each run's ticker closed at on the last trading day before the deploy, and its price on the morning of it. */
export const CLOSES: Record<string, string> = { ...Object.fromEntries(Object.values(RUNS).map((r) => [r.ticker, '50.00'])), IBH: '60.40' }
export const PRICES: Record<string, string> = { ...CLOSES }

const STRATEGY = { mr: 'mean-reversion', vr: 'value-rebalancing', ib: 'infinite-buying' } as const
const CREATED = '2027-01-04 15:00:00'

const order = (side: string, type: string, kind: string, price: string, shares: number) => ({ side, type, kind, price, shares, remarks: [] })

/** What the engine gives `ibSent` on the day of the deploy, so that the orders the old server sent are still the plan's. */
const TODAY_ORDERS = [
  order('buy', 'loc', 'main', '568900', 4), order('buy', 'loc', 'average', '500000', 6),
  ...['454500', '416600', '384600', '357100'].map((price) => order('buy', 'loc', 'ladder', price, 1)),
  order('sell', 'loc', 'quarter', '569000', 2), order('sell', 'limit', 'take-profit', '575000', 6),
]

/** Ten buckets of a $10,000.00 pool, one of them held. */
function held(shares: number, price: string): string {
  const state: RunState = emptyState(10)
  state.buckets[0] = { index: 0, state: 'held', shares, buyPrice: parseUsd(price), buyFeeCents: 0, filledOn: '2027-01-05' }
  state.cashCents = 1_000_000 - shares * Number(parseUsd(price) / 100n)
  return serializeState(state)
}

export async function insertOldRows(db: ScratchDb) {
  const q = (text: string, values: unknown[] = []) => db.$client.query(text, values)
  const insert = (table: string, row: Record<string, unknown>) =>
    q(`INSERT INTO ${table} (${Object.keys(row).map((k) => `\`${k}\``).join(', ')}) VALUES (?)`, [Object.values(row)])

  const run = (r: { id: number; ticker: string }, strategy: keyof typeof STRATEGY, status = 'active') => insert('strategy_runs', {
    id: r.id, strategy_key: STRATEGY[strategy], ticker: r.ticker, name: `run ${r.ticker}`, cost_ppm: 0, status, created_at: CREATED,
  })
  /** Closes of every trading day up to Friday the 12th: `before` until `from`, `after` from it on. */
  const closes = async (ticker: string, before = '50.00', from = SPLIT_ON, after = before, through = '2027-02-12') => {
    for (let n = Date.UTC(2027, 0, 20); n <= Date.parse(through); n += 86_400_000) {
      const day = new Date(n).toISOString().slice(0, 10)
      if (isTradingDay(day)) await insert('price_history', { ticker, trade_date: day, close: Number(parseUsd(day < from ? before : after)) })
    }
  }
  const split = (ticker: string, day = SPLIT_ON, source = 'provider') => insert('price_splits', {
    ticker, effective_on: day, numerator: 2, denominator: 1, source,
  })
  const asked = (r: { id: number }) => insert('run_split_asks', { run_id: r.id, effective_on: SPLIT_ON, asked_at: '2027-02-10 12:30:00' })
  const answered = (r: { id: number; ticker: string }, kind: 'confirmed' | 'none', o: Record<string, unknown> = {}) => insert('run_split_answers', {
    run_id: r.id, ticker: r.ticker, effective_on: SPLIT_ON, numerator: 2, denominator: 1, kind, shares_before: 30,
    shares_after: kind === 'none' ? null : 60, cash_in_lieu_cents: 0, created_at: '2027-02-11 15:00:00', ...o,
  })

  const mr = async (r: { id: number; ticker: string }, stateJson: string, bought = '50.00') => {
    await run(r, 'mr')
    await insert('mr_runs', { run_id: r.id, pool_cents: 1_000_000, state_json: stateJson })
    // the old server rewrote these rows with every save of the state
    for (const b of parseState(stateJson).buckets) {
      await insert('mr_buckets', {
        run_id: r.id, idx: b.index, state: b.state, shares: b.shares, buy_fee_cents: b.buyFeeCents,
        buy_price_myriadths: b.state === 'empty' ? null : Number(b.buyPrice), filled_on: b.state === 'empty' ? null : b.filledOn,
      })
    }
    await insert('mr_fills', {
      run_id: r.id, bucket_idx: 0, side: 'buy', ticker: r.ticker, shares: 30, price: Number(parseUsd(bought)), fee: 0, filled_on: '2027-01-05', source: 'manual',
    })
  }
  const vr = async (r: { id: number; ticker: string }) => {
    await run(r, 'vr')
    await insert('vr_runs', { run_id: r.id, g: 10, formula: 'basic', band_ppm: 150_000, spend_limit_ppm: 500_000, initial_v_cents: 150_000 })
    await insert('vr_cycles', {
      run_id: r.id, seq: 1, scheduled_start: '2027-02-08', start_date: '2027-02-08', v_cents: 150_000, band_min_cents: 127_500, band_max_cents: 172_500,
      open_shares: 30, open_pool_cents: 850_000, buy_budget_cents: 425_000, buy_lot: 2, sell_lot: 2, g: 10, formula: 'basic', created_at: '2027-02-08 12:30:00',
    })
    await insert('vr_cash_moves', { run_id: r.id, kind: 'open', amount_cents: 1_000_000, moved_on: '2027-01-04' })
    await insert('vr_fills', { run_id: r.id, side: 'buy', shares: 30, price: Number(parseUsd('50.00')), fee: 0, filled_on: '2027-01-05', source: 'manual' })
  }
  /** An IB run with one bought lot; `hold`: the evidence it was held on, as the old job paused it (`ib_runs.hold_reason` and the hold). */
  const ib = async (r: { id: number; ticker: string }, shares: number, price: string, hold?: Record<string, unknown>) => {
    await run(r, 'ib', hold ? 'paused' : 'active')
    await insert('ib_runs', {
      run_id: r.id, splits: 20, pool_cents: 1_000_000, volatility_ppm: 150_000, take_profit_ppm: 150_000, take_profit_type: 'normal',
      assume_from: '2027-01-04', hold_reason: hold ? 'split-suspected' : null,
    })
    await insert('ib_cycles', { run_id: r.id, seq: 1, start_date: '2027-01-04', pool_cents: 1_000_000, surplus_cents: 0, splits: 20, volatility_ppm: 150_000, cost_ppm: 0 })
    await insert('ib_fills', { run_id: r.id, side: 'buy', shares, price: Number(parseUsd(price)), fee: 0, filled_on: '2027-01-05', source: 'manual' })
    if (hold) await insert('ib_holds', { run_id: r.id, reason: 'split-suspected', ...hold })
  }
  /** The old job's row of a day's orders, sent at 04:30 New York; without `orders`, a buy under the market and a take-profit over it. */
  const sent = (r: { id: number }, day: string, orders: unknown[] = [order('buy', 'loc', 'main', '400000', 4), order('sell', 'limit', 'take-profit', '600000', 8)]) =>
    insert('ib_day_logs', {
      run_id: r.id, trade_date: day, kind: 'morning', state_json: JSON.stringify({ date: day, cycleSeq: 1, ref: { price: '500000', source: 'premarket' } }),
      orders_json: JSON.stringify(orders), explain_json: '[]', engine_version: 6, created_at: `${day} 09:30:00`, delivery: 'telegram',
    })

  await insert('settings', { key: 'splitHoldFrom', value: '2027-01-01' })

  await mr(RUNS.mrAsked, held(30, '50.00'))
  await split('MRA')
  await asked(RUNS.mrAsked)
  await closes('MRA')

  await vr(RUNS.vrDue)
  await insert('split_calendar', { ticker: 'VRD', effective_on: SPLIT_ON, numerator: 2, denominator: 1, ratio_text: '2 : 1', source: 'nasdaq' })
  await asked(RUNS.vrDue)
  await closes('VRD')

  await vr(RUNS.vrUnasked)
  await split('VRU')
  await closes('VRU')

  // confirmed: the old answer had doubled the bucket and kept the state it replaced
  await mr(RUNS.mrConfirmed, held(60, '25.00'))
  await split('MRC')
  await asked(RUNS.mrConfirmed)
  await answered(RUNS.mrConfirmed, 'confirmed', { state_before: held(30, '50.00') })
  await closes('MRC')

  await vr(RUNS.vrDenied)
  await split('VRX')
  await asked(RUNS.vrDenied)
  await answered(RUNS.vrDenied, 'none')
  await closes('VRX')

  await mr(RUNS.mrDenied, held(30, '50.00'))
  await split('MRX')
  await answered(RUNS.mrDenied, 'none')
  await closes('MRX')

  await ib(RUNS.ibPremarket, 8, '120.00', { from_date: SPLIT_ON, split_trigger: 'premarket', price_before: 1_201_000, price_after: 604_000 })
  await closes('IBH', '120.10', SPLIT_ON, '60.40')
  await ib(RUNS.ibMissing, 8, '50.00', { from_date: '2027-02-11', split_trigger: 'missing' })
  await closes('IBM', '50.00', SPLIT_ON, '50.00', '2027-02-09')

  await ib(RUNS.ibCarried, 8, '100.00')
  await split('IBA')
  await closes('IBA')
  for (const day of [SPLIT_ON, '2027-02-11', '2027-02-12']) await sent(RUNS.ibCarried, day)

  await ib(RUNS.ibSent, 8, '50.00')
  await closes('IBS')
  await sent(RUNS.ibSent, '2027-02-12')
  await sent(RUNS.ibSent, DEPLOY_DAY, TODAY_ORDERS)

  await ib(RUNS.ibOwner, 8, '100.00')
  await split('OWN', OWNER_ON, 'owner')
  // the old server stored his entry as two rows: the split, and the run's answer to it
  await insert('ib_corrections', { run_id: RUNS.ibOwner.id, kind: 'split', effective_on: OWNER_ON, ratio_num: 2, ratio_den: 1, created_at: '2027-02-08 15:00:00' })
  await closes('OWN', '100.00', OWNER_ON, '50.00')

  await mr(RUNS.mrOwner, held(60, '50.00'), '100.00')
  await split('OWM', OWNER_ON, 'owner')
  await answered(RUNS.mrOwner, 'confirmed', { effective_on: OWNER_ON, state_before: held(30, '100.00') })
  await closes('OWM', '100.00', OWNER_ON, '50.00')

  await mr(RUNS.mrPlain, held(30, '50.00'))
  // its buy as the old server left it: the morning's order, marked filled, and the cash the booking took
  await insert('mr_orders', {
    run_id: RUNS.mrPlain.id, trade_date: '2027-01-05', kind: 'buy_loc', bucket_idx: 0, limit_price: Number(parseUsd('50.00')), shares: 30, status: 'filled',
  })
  await insert('mr_ledger', {
    run_id: RUNS.mrPlain.id, ts: '2027-01-05 21:30:00', kind: 'buy', amount_cents: -150_000, ref: JSON.stringify({ bookedOn: '2027-01-05', filledOn: '2027-01-05' }),
  })
  await closes('PLM')
  await vr(RUNS.vrPlain)
  await closes('PLV')
}
