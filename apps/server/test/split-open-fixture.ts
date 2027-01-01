import { emptyState, type ISODate } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { IbCorrectionRow } from '../src/domain/ib/repo-types'
import type { RunSplitAnswerRow, SplitEventRow } from '../src/domain/run-split-types'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { openSplitDto, openSplitFor, pauseRunOf, type PauseStrategy } from '../src/domain/split-open'
import { makeFakes } from './http-fakes'

export const TODAY = '2027-02-10'
export const PREV = '2027-02-09'
export const PREV2 = '2027-02-08'
export const TOMORROW = '2027-02-11'
export const KINDS = ['mr', 'vr', 'ib'] as const
/** 04:31 New York of TODAY, epoch seconds. */
export const PRICED_AT = Date.parse('2027-02-10T09:31:00Z') / 1000

/**
 * In-memory repositories with TQQQ runs of any strategy and one helper per thing a split is found or closed by. Both split settings are
 * stored, dated before every day a test uses.
 */
export function splitWorld() {
  const f = makeFakes()
  f.settings[SPLIT_HOLD_FROM] = '2027-01-01'
  f.settings[SPLIT_PAUSE_FROM] = '2027-01-01'
  const repos = f.repos

  /** MR holds `shares` in one bucket, VR has bought them; both bought before every split a test uses. */
  async function run(kind: PauseStrategy, shares = 30, ticker = 'TQQQ') {
    const name = `${kind}-${ticker}`
    let id: number
    if (kind === 'mr') {
      id = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name, poolCents: 1_000_000, costPpm: 0 })
      const state = { ...emptyState(10), cashCents: 100_000 }
      if (shares > 0) {
        state.buckets[0] = { index: 0, state: 'held', shares, buyPrice: 1_000_000n, buyFeeCents: 0, filledOn: '2027-01-05' }
        await repos.fillRepo.insert({ runId: id, bucketIdx: 0, side: 'buy', ticker, shares, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual' })
      }
      f.states.set(id, state)
    } else if (kind === 'vr') {
      id = await repos.vrRunRepo.create({
        ticker, name, costPpm: 0, initialVCents: 1_000_000, openingCashCents: 1_000_000, openedOn: '2027-01-04',
        g: 10, formula: 'basic', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 0,
      })
      if (shares > 0) await repos.vrFillRepo.insert({ runId: id, side: 'buy', shares, price: 1_000_000n, fee: 0, filledOn: '2027-01-05', source: 'manual' })
    } else {
      id = await repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 1_000_000), ticker, name, costPpm: 0, startDate: '2027-01-04' })
    }
    return (await pauseRunOf(repos, id))!
  }

  const recorded = (effectiveOn = TODAY, numerator = 2, denominator = 1, source: 'provider' | 'owner' = 'provider') => {
    f.priceSplits.push({ ticker: 'TQQQ', effectiveOn, numerator, denominator, source, recordedAt: '2027-01-01 00:00:00' })
  }
  const pending = (effectiveOn = TODAY, numerator = 2, denominator = 1) => {
    f.pendingSplits.push({ ticker: 'TQQQ', effectiveOn, numerator, denominator, quiet: false, firstSeenAtMs: 0, lastTriedAtMs: 0 })
  }
  const due = (effectiveOn = TODAY, numerator: number | null = 2, denominator: number | null = 1) =>
    f.cal.seed([{ ticker: 'TQQQ', effectiveOn, numerator, denominator }])[0]!
  const close = (tradeDate: ISODate, price: bigint) => { f.priceHistory.push({ ticker: 'TQQQ', tradeDate, close: price }) }
  const price = (tradeDate: ISODate, value: bigint) => {
    f.ib.refs.push({ ticker: 'TQQQ', tradeDate, price: value, source: 'premarket', pricedAt: PRICED_AT })
  }
  /** 120.10 (close of PREV) against 60.40 (price of TODAY). */
  const jump = () => { close(PREV, 1_201_000n); price(TODAY, 604_000n) }

  const event = (runId: number, over: Partial<SplitEventRow> = {}): SplitEventRow => {
    const row: SplitEventRow = {
      runId, effectiveOn: TODAY, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', openedAt: 1, toldAt: null,
      askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null, ...over,
    }
    f.splitEvents.events.push(row)
    return row
  }
  const answer = (runId: number, over: Partial<RunSplitAnswerRow> = {}) => {
    f.runSplits.answers.push({
      id: 100 + f.runSplits.answers.length, runId, ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1, kind: 'edited', sharesAfter: 60,
      cashInLieuCents: 0, sharesBefore: 30, stateBefore: null, createdAt: '2027-02-10 15:00:00', createdAtMs: Date.parse('2027-02-10T15:00:00Z'), ...over,
    })
  }
  const correction = (runId: number, kind: IbCorrectionRow['kind'], effectiveOn: ISODate, ratioNum: number | null = null, ratioDen: number | null = null) => {
    f.ib.corrections.push({
      id: 100 + f.ib.corrections.length, runId, kind, effectiveOn, ratioNum, ratioDen, shares: null, avgPrice: null, amountCents: null, note: null,
      createdAt: '2027-02-10 15:00:00',
    })
  }

  type Run = Awaited<ReturnType<typeof run>>
  const find = async (r: Run, today: ISODate = TODAY) => (await openSplitFor(repos, r, today)).open
  const dto = (r: Run, today: ISODate = TODAY) => openSplitDto(repos, r, today)

  return { f, repos, run, recorded, pending, due, close, price, jump, event, answer, correction, find, dto }
}
export type SplitWorld = ReturnType<typeof splitWorld>
