import { dayInfo, prevTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooks, ibCloseAt } from '@st/strategies/infinite-buying'
import { evalCents, vrBooks } from '@st/strategies/value-rebalancing'
import { assumption } from './ib/assumed'
import type { IbLoadRepos, IbParts } from './ib/load'
import { openedParts } from './ib/read-open'
import { sliceOf } from './ib/slice'
import type { IbPendingRepo } from './ib/repo-types'
import { openDays } from './ib/view'
import { rowBlockOf, type IbRowBlock } from './ib/split-block'
import type { PendingRepo, RepoSurface, RunRepo } from './repo-types'
import { closeThroughAnswers } from './run-split-prefill'
import { normTicker } from './ticker'
import type { RunPauseCause, RunSplitRepo } from './run-split-types'
import { openSplitDto, type OpenSplitDto, type OpenSplitRepos, type SplitRunKey } from './split-open'
import { vrSplitsOf } from './vr/split-read'
import type { VrCashRepo, VrFillRepo, VrPendingRepo, VrRunRepo } from './vr/repo-types'
import { lastCloseOf, toEngineFill } from './vr/view'
import { jumpClosesFrom } from './split-jump'

export type DashboardStrategy = 'mean-reversion' | 'value-rebalancing' | 'infinite-buying'
export interface DashboardRunInput {
  id: number; name: string; ticker: string; status: 'active' | 'paused' | 'closed'
  shares: number; cashCents: number; waiting: number
  lastClose: { date: ISODate; close: bigint } | null   // newest stored close of the ticker
  unreadable?: true                                     // the run's books could not be read: its row carries the error marker and no amounts
  splitHold?: OpenSplitDto | null                       // the run's open split; an MR or VR run's shares and the stored close may not match then
  pauseCause?: RunPauseCause | null
  blocked?: IbRowBlock | null                           // an IB run's `rowBlockOf`
}
export interface DashboardRow {
  id: number; name: string; ticker: string; status: 'active' | 'paused'
  shares: number
  close: bigint | null; closeDate: ISODate | null      // both null when shares is 0 or no close is stored
  closeMark: 'missing' | 'older' | null
  stockCents: number | null                             // null when closeMark is 'missing', on an MR or VR open split, or on an error
  splitHold: OpenSplitDto | null                        // on an MR or VR row with shares, valueCents is its cash alone
  pauseCause: RunPauseCause | null                      // null on a paused run: he paused it himself
  blocked: IbRowBlock | null                            // today's price blocks the orders of this active IB run
  cashCents: number; valueCents: number; waiting: number
  error?: 'books-unreadable'                            // set only on a run whose books could not be read (amounts 0, stockCents null)
}
export interface DashboardGroup { strategy: DashboardStrategy; totalCents: number; incomplete: boolean; olderClose: boolean; runs: DashboardRow[] }
export interface Dashboard { today: ISODate; closeDate: ISODate | null; closesBehind: boolean; groups: [DashboardGroup, DashboardGroup, DashboardGroup] }

/** With what loading an IB run's parts reads; the closes are also read per ticker for the valuation. */
export interface DashboardRepos extends IbLoadRepos, Pick<OpenSplitRepos, 'splitEventRepo' | 'priceSplitPendingRepo' | 'splitCalendarRepo' | 'settingsRepo'> {
  runRepo: Pick<RunRepo, 'list'>
  /** The MR and VR rows read the newest close of a ticker, not its history. */
  priceHistoryRepo: IbLoadRepos['priceHistoryRepo'] & { latestClose(ticker: string): Promise<{ tradeDate: ISODate; close: bigint } | null> }
  bucketRepo: Pick<RepoSurface['bucketRepo'], 'loadState'>
  pendingRepo: Pick<PendingRepo, 'listPending'>
  /** The MR and VR runs' answers: the VR books and every stored close are read through them. */
  runSplitRepo: Pick<RunSplitRepo, 'listForRun'>
  vrRunRepo: Pick<VrRunRepo, 'list'>
  vrFillRepo: Pick<VrFillRepo, 'listForRun'>
  vrCashRepo: Pick<VrCashRepo, 'listForRun'>
  vrPendingRepo: Pick<VrPendingRepo, 'countPending'>
  ibPendingRepo: Pick<IbPendingRepo, 'countPending'>
}

/** The repos with the closes and recorded splits of each ticker answered from what was read already (the closes from the `from` day on). */
function readOnce(
  r: DashboardRepos, closes: ReadonlyMap<string, Awaited<ReturnType<DashboardRepos['priceHistoryRepo']['listForTicker']>>>,
  splits: ReadonlyMap<string, Awaited<ReturnType<DashboardRepos['priceSplitRepo']['listForTicker']>>>,
): IbLoadRepos {
  return {
    ...r,
    priceHistoryRepo: {
      listForTicker: async (ticker, from) => {
        const rows = closes.get(normTicker(ticker))
        return rows === undefined ? r.priceHistoryRepo.listForTicker(ticker, from) : from === undefined ? rows : rows.filter((x) => x.tradeDate >= from)
      },
    },
    priceSplitRepo: { listForTicker: async (ticker) => splits.get(normTicker(ticker)) ?? r.priceSplitRepo.listForTicker(ticker) },
  }
}

type Live = DashboardRunInput & { status: 'active' | 'paused' }

/** `unvaluedOnSplit`: MR and VR shares are not valued while a split is open; IB books and closes are shown as they are. */
function firstPass(i: Live, unvaluedOnSplit: boolean): DashboardRow {
  const { id, name, ticker, status, shares, cashCents, waiting, lastClose } = i
  const splitHold = i.unreadable ? null : i.splitHold ?? null
  const base = { id, name, ticker, status, shares, cashCents, waiting, splitHold, pauseCause: i.pauseCause ?? null, blocked: i.blocked ?? null }
  if (i.unreadable) return { ...base, close: null, closeDate: null, closeMark: null, stockCents: null, valueCents: 0, error: 'books-unreadable' }
  if (shares === 0) return { ...base, close: null, closeDate: null, closeMark: null, stockCents: 0, valueCents: cashCents }
  if (splitHold !== null && unvaluedOnSplit) return { ...base, close: null, closeDate: null, closeMark: null, stockCents: null, valueCents: cashCents }
  if (lastClose === null) return { ...base, close: null, closeDate: null, closeMark: 'missing', stockCents: null, valueCents: cashCents }
  const stockCents = evalCents(shares, lastClose.close)
  return { ...base, close: lastClose.close, closeDate: lastClose.date, closeMark: null, stockCents, valueCents: stockCents + cashCents }
}

const rowsOf = (inputs: readonly DashboardRunInput[], unvaluedOnSplit: boolean): DashboardRow[] =>
  inputs.filter((r): r is Live => r.status !== 'closed').sort((a, b) => a.id - b.id).map((r) => firstPass(r, unvaluedOnSplit))

function groupOf(strategy: DashboardStrategy, rows: DashboardRow[], pageDate: ISODate | null): DashboardGroup {
  const runs = rows.map((r): DashboardRow => (r.closeDate !== null && pageDate !== null && r.closeDate < pageDate ? { ...r, closeMark: 'older' } : r))
  return {
    strategy,
    totalCents: runs.reduce((n, r) => n + r.valueCents, 0),
    incomplete: runs.some((r) => r.closeMark === 'missing' || r.error !== undefined || (r.splitHold !== null && r.stockCents === null)),
    olderClose: runs.some((r) => r.closeMark === 'older'),
    runs,
  }
}

/** From this New York wall time on a trading day the evening job (17:00) has stored the day's close. */
export const EVENING_SETTLED = '17:30'

/** The close the page should have by now: today's from 17:30 New York on a trading day, else the previous trading day's. */
export function expectedCloseDate(today: ISODate, etTime: string): ISODate {
  return dayInfo(today).open && etTime >= EVENING_SETTLED ? today : prevTradingDay(today)
}

export function buildDashboard(i: { today: ISODate; expectedClose: ISODate; mr: readonly DashboardRunInput[]; vr: readonly DashboardRunInput[]; ib: readonly DashboardRunInput[] }): Dashboard {
  const mr = rowsOf(i.mr, true)
  const vr = rowsOf(i.vr, true)
  const ib = rowsOf(i.ib, false)
  let closeDate: ISODate | null = null
  for (const r of [...mr, ...vr, ...ib]) if (r.closeDate !== null && (closeDate === null || r.closeDate > closeDate)) closeDate = r.closeDate
  const closesBehind = closeDate !== null && closeDate < i.expectedClose
  return { today: i.today, closeDate, closesBehind, groups: [groupOf('mean-reversion', mr, closeDate), groupOf('value-rebalancing', vr, closeDate), groupOf('infinite-buying', ib, closeDate)] }
}

/** One run's input, or the marker input when reading its books throws: the page still answers, the row says so and its group is incomplete. */
async function readRun(
  strategy: DashboardStrategy, x: { id: number; name: string; ticker: string; status: 'active' | 'paused' | 'closed'; pauseCause: RunPauseCause | null },
  read: () => Promise<DashboardRunInput>,
): Promise<DashboardRunInput> {
  try {
    return { ...(await read()), pauseCause: x.pauseCause }
  } catch (e) {
    console.error('dashboard books unreadable:', { strategy, runId: x.id }, String(e))
    return { id: x.id, name: x.name, ticker: x.ticker, status: x.status, pauseCause: x.pauseCause, shares: 0, cashCents: 0, waiting: 0, lastClose: null, unreadable: true }
  }
}

/** `ibAssumeBefore`: the order day the parts of the IB runs are loaded with, each run's next cycle opened first (`openedParts`). */
export async function loadDashboard(deps: { repos: DashboardRepos; today: ISODate; expectedClose: ISODate; ibAssumeBefore: ISODate }): Promise<Dashboard> {
  const r = deps.repos
  const [mrRuns, pending, vrRuns, ibRuns] = await Promise.all([r.runRepo.list(), r.pendingRepo.listPending(), r.vrRunRepo.list(), r.ibRunRepo.list()])
  const mrLive = mrRuns.filter((x) => x.status !== 'closed')
  const vrLive = vrRuns.filter((x) => x.status !== 'closed')
  const ibLive = ibRuns.filter((x) => x.status !== 'closed')
  const waitingByRun = new Map<number, number>()
  for (const p of pending) waitingByRun.set(p.runId, (waitingByRun.get(p.runId) ?? 0) + 1)
  const tickersOf = (runs: readonly { ticker: string }[]) => [...new Set(runs.map((x) => normTicker(x.ticker)))]
  const allTickers = tickersOf([...mrLive, ...vrLive, ...ibLive])

  // The MR and VR rows read the newest close of each ticker, and the last closes a price jump is looked for in (a ticker with
  // an IB run has them among all its closes); the IB runs' parts read each ticker's closes once.
  const ibTickers = tickersOf(ibLive)
  const jumpFrom = jumpClosesFrom(deps.today)
  const [latestRows, ibCloseRows, jumpRows, splitList, refList] = await Promise.all([
    Promise.all(tickersOf([...mrLive, ...vrLive]).map(async (t) => [t, await r.priceHistoryRepo.latestClose(t)] as const)),
    Promise.all(ibTickers.map(async (t) => [t, await r.priceHistoryRepo.listForTicker(t)] as const)),
    Promise.all(tickersOf([...mrLive, ...vrLive]).filter((t) => !ibTickers.includes(t)).map(async (t) => [t, await r.priceHistoryRepo.listForTicker(t, jumpFrom)] as const)),
    Promise.all(allTickers.map(async (t) => [t, await r.priceSplitRepo.listForTicker(t)] as const)),
    Promise.all(ibTickers.map(async (t) => [t, await r.ibRefPriceRepo.get(t, deps.today)] as const)),
  ])
  const closes = new Map<string, ReturnType<typeof lastCloseOf>>([
    ...latestRows.map(([t, row]) => [t, row === null ? null : { date: row.tradeDate, close: row.close }] as const),
    ...ibCloseRows.map(([t, rows]) => [t, lastCloseOf(rows)] as const),
  ])
  const splits = new Map(splitList)
  const refs = new Map(refList)
  // The stored close of a MR or VR run is read through the run's answers until the provider records the split (C9).
  const closeOf = (x: { ticker: string }, answers: Parameters<typeof closeThroughAnswers>[1]) => {
    const stored = closes.get(normTicker(x.ticker)) ?? null
    return stored === null ? null : { date: stored.date, close: closeThroughAnswers(stored, answers, splits.get(normTicker(x.ticker)) ?? [], deps.today) }
  }
  // Every run of a ticker reads its closes and recorded splits from what was read above.
  const ibRepos = readOnce(r, new Map([...jumpRows, ...ibCloseRows]), splits)
  const splitRepos = { ...r, priceHistoryRepo: ibRepos.priceHistoryRepo, priceSplitRepo: ibRepos.priceSplitRepo }

  // With a split open, a MR or VR run's shares may be pre-split while its stored close is already post-split: the row is not valued.
  // The answers are read once: the open split, the books and the close come from one snapshot of them.
  const holdOf = async (run: SplitRunKey) => {
    const answers = await r.runSplitRepo.listForRun(run.id)
    const splitHold = await openSplitDto({ ...splitRepos, runSplitRepo: { listForRun: async () => answers } }, run, deps.today)
    return { answers, splitHold }
  }
  const keyOf = (strategy: SplitRunKey['strategy'], x: Omit<SplitRunKey, 'strategy'>): SplitRunKey =>
    ({ id: x.id, strategy, ticker: x.ticker, status: x.status, createdAt: x.createdAt })
  const mr = await Promise.all(mrLive.map((x) => readRun('mean-reversion', x, async (): Promise<DashboardRunInput> => {
    const [state, { answers, splitHold }] = await Promise.all([r.bucketRepo.loadState(x.id), holdOf(keyOf('mr', x))])
    return {
      id: x.id, name: x.name, ticker: x.ticker, status: x.status,
      shares: state.buckets.filter((b) => b.state !== 'empty').reduce((sum, b) => sum + b.shares, 0),
      cashCents: state.cashCents, waiting: waitingByRun.get(x.id) ?? 0, lastClose: closeOf(x, answers), splitHold,
    }
  })))
  const vr = await Promise.all(vrLive.map((x) => readRun('value-rebalancing', x, async (): Promise<DashboardRunInput> => {
    const [fills, moves, waiting, { answers, splitHold }] = await Promise.all([r.vrFillRepo.listForRun(x.id), r.vrCashRepo.listForRun(x.id), r.vrPendingRepo.countPending(x.id), holdOf(keyOf('vr', x))])
    const books = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers))
    return { id: x.id, name: x.name, ticker: x.ticker, status: x.status, shares: books.shares, cashCents: books.poolCents, waiting, lastClose: closeOf(x, answers), splitHold }
  })))
  // Each live IB run is read under its own lock, one after the other, with the next cycle opened first as a write would open it.
  // The parts load reads the ticker's closes and recorded splits again: it is given the ones read above, once per ticker however many runs use it.
  const ib: DashboardRunInput[] = []
  for (const x of ibLive) {
    ib.push(await readRun('infinite-buying', x, async (): Promise<DashboardRunInput> => {
      const parts = await openedParts(x, ibRepos, deps.ibAssumeBefore)
      const ibWaiting = await r.ibPendingRepo.countPending(x.id)
      const cycle = parts.cycles.at(-1)
      const stored = closes.get(normTicker(x.ticker)) ?? null
      const splitHold = await openSplitDto(splitRepos, keyOf('ib', x), deps.today)
      if (cycle === undefined) return { id: x.id, name: x.name, ticker: x.ticker, status: x.status, shares: 0, cashCents: 0, waiting: ibWaiting, lastClose: stored, splitHold }
      const slice = sliceOf(parts, cycle)
      const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
      // The books count the assumed fills, and `waiting` is the number of days they are assumed for plus the waiting screenshot rows: the run page's two counts.
      // The books count the recorded splits, so the close is read through them too, as the run page reads it.
      const lastClose = stored === null ? null : { date: stored.date, close: ibCloseAt(stored, slice.priceSplits, deps.today) }
      const waiting = openDays(assumption(parts, cycle)) + ibWaiting
      const blocked = rowBlockOf(parts, refs.get(normTicker(x.ticker)) ?? null, deps.ibAssumeBefore, deps.today)
      return { id: x.id, name: x.name, ticker: x.ticker, status: x.status, shares: books.shares, cashCents: books.cashCents + cycle.surplusCents, waiting, lastClose, splitHold, blocked }
    }))
  }
  return buildDashboard({ today: deps.today, expectedClose: deps.expectedClose, mr, vr, ib })
}
