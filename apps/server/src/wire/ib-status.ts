import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import { renderIbOrdersBlock, renderIbOrdersCancelled, renderIbStatus, type IbOrdersEarly } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { assumption } from '../domain/ib/assumed'
import { assumedForPlan } from '../domain/ib/assumed-views'
import { bookedTakeProfitShares, earlyOf } from '../domain/ib/day-log'
import { storedDaysOf } from '../domain/ib/day-plan'
import type { IbLoadRepos } from '../domain/ib/load'
import { openedParts } from '../domain/ib/read-open'
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types'
import { sliceOf } from '../domain/ib/slice'
import { openDays } from '../domain/ib/view'

// Each active or paused run is read under its own lock, one after the other, with the next cycle opened first as a write would open it (`openedParts`). A run whose block fails is logged and left out, so the other blocks still go out.
async function liveBlocks(repos: IbRepos, what: 'status' | 'orders', build: (run: IbRunRow) => Promise<string | null>): Promise<string[]> {
  const blocks: string[] = []
  for (const run of await repos.ibRunRepo.list()) {
    if (run.status !== 'active' && run.status !== 'paused') continue
    try {
      const block = await build(run)
      if (block !== null) blocks.push(block)
    } catch (e) {
      console.error(`ib ${what} block failed:`, { runId: run.id }, String(e))
    }
  }
  return blocks
}

/** The logged state of the newest part of today: null with no part, or with a text that is no state. */
async function todaysState(repos: IbRepos, runId: number, today: ISODate): Promise<{ kind?: string; reverseDay?: number; t?: string } | null> {
  const newest = (await repos.ibDayPlanRepo.full(runId, today)).sort((a, b) => a.fixedAt - b.fixedAt || a.id - b.id).at(-1)
  if (newest === undefined) return null
  try {
    return JSON.parse(newest.stateJson)
  } catch (e) {
    console.error('ib status: the stored state cannot be read:', { runId }, String(e))
    return null
  }
}

/**
 * The books of each active or paused run's current cycle (a paused one says so, `ib-status-paused` or `ib-status-held`), what today's newest stored part says about the day, how many assumed days
 * of that cycle are open and how many screenshot rows wait. `assumeBefore`: the order day the parts are loaded with.
 */
export function ibStatusBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, assumeBefore: ISODate): Promise<string[]> {
  return liveBlocks(repos, 'status', async (run) => {
    const parts = await openedParts(run, repos, assumeBefore)
    const cycle = parts.cycles.at(-1)
    if (!cycle) return null
    const slice = sliceOf(parts, cycle)
    const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
    const state = (await todaysState(repos, run.id, today)) ?? {}
    return renderIbStatus({
      runId: run.id, ticker: run.ticker, shares: books.shares, cashCents: books.cashCents,
      kind: state.kind ?? null, reverseDay: state.reverseDay ?? 0, t: state.t ?? null, assumedDays: openDays(assumption(parts, cycle)),
      waitingCount: await repos.ibPendingRepo.countPending(run.id),
      paused: run.status !== 'paused' ? null : run.holdReason === 'split-suspected' ? 'split' : 'owner',
    }, lang)
  })
}

/**
 * The stored orders of the order day, else of today, per run (`storedDaysOf`: the parts' union). A day with its cancel mark says that its
 * orders are void and lists none (one fixed with no orders adds nothing). A run with no part on either day, or with no orders, adds nothing; a day that cannot be read is a failed
 * block. Delivery is not read: this is the owner's fallback. When the day is today, the block ends with the line the orders message has for a
 * take-profit of today that the app counts (the parts read as `/status` reads them, the next cycle opened first).
 */
export function ibOrdersBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, orderDate: ISODate): Promise<string[]> {
  return liveBlocks(repos, 'orders', async (run) => {
    for (const date of new Set([orderDate, today])) {
      const [rows, mark] = await Promise.all([repos.ibDayPlanRepo.forDates(run.id, [date]), repos.ibDayCancelRepo.get(run.id, date)])
      const [day] = storedDaysOf(rows)
      // A day fixed with no orders has nothing to cancel at the broker.
      if (mark !== null) return day?.orders?.length === 0 ? null : renderIbOrdersCancelled({ runId: run.id, ticker: run.ticker, date, cause: mark.by.cause }, lang)
      if (day === undefined) continue
      if (day.orders === null) throw new Error(`the stored orders of ${date} cannot be read`)
      if (day.orders.length === 0) return null
      const early = date === today ? await earlyToday(repos, run, today, orderDate) : undefined
      return renderIbOrdersBlock({ runId: run.id, ticker: run.ticker, date, orders: day.orders, ...(early === undefined ? {} : { early }) }, lang)
    }
    return null
  })
}

async function earlyToday(repos: IbLoadRepos, run: IbRunRow, today: ISODate, orderDate: ISODate): Promise<IbOrdersEarly | undefined> {
  const parts = await openedParts(run, repos, orderDate)
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return undefined
  const booked = bookedTakeProfitShares(parts.fills, today)
  return earlyOf({ date: today, ...assumedForPlan(assumption(parts, cycle), today), takeProfitBooked: booked > 0 }, booked)
}
