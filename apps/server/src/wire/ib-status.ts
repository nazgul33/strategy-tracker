import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import { renderIbOrdersBlock, renderIbStatus, type IbOrderLine, type IbOrdersEarly } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { assumption } from '../domain/ib/assumed'
import { assumedForPlan } from '../domain/ib/assumed-views'
import { bookedTakeProfitShares, earlyOf } from '../domain/ib/day-log'
import { withTexts } from '../domain/ib/day-log-read'
import type { IbLoadRepos } from '../domain/ib/load'
import type { IbOrderDto } from '../domain/ib/order-wire'
import { openedParts } from '../domain/ib/read-open'
import type { IbDayLogRow, IbRepos, IbRunRow } from '../domain/ib/repo-types'
import { MESSAGE_KINDS, SENT_KINDS } from '../domain/ib/sent-orders'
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

const todaysRow = async (repos: IbRepos, run: IbRunRow, today: ISODate): Promise<IbDayLogRow | null> =>
  withTexts(repos.ibDayLogRepo, await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS))

const lineOf = (o: IbOrderDto): IbOrderLine => ({ ...o, price: o.price === null ? null : BigInt(o.price) })

/**
 * The books of each active or paused run's current cycle (a paused one says so, `ib-status-paused` or `ib-status-held`), what today's newest morning or resend row says about the day, how many assumed days
 * of that cycle are open and how many screenshot rows wait. `assumeBefore`: the order day the parts are loaded with.
 */
export function ibStatusBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, assumeBefore: ISODate): Promise<string[]> {
  return liveBlocks(repos, 'status', async (run) => {
    const parts = await openedParts(run, repos, assumeBefore)
    const cycle = parts.cycles.at(-1)
    if (!cycle) return null
    const slice = sliceOf(parts, cycle)
    const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
    const state = (await todaysRow(repos, run, today).then((r) => (r === null ? null : JSON.parse(r.stateJson)))) ?? {}
    return renderIbStatus({
      runId: run.id, ticker: run.ticker, shares: books.shares, cashCents: books.cashCents,
      kind: state.kind ?? null, reverseDay: state.reverseDay ?? 0, t: state.t ?? null, assumedDays: openDays(assumption(parts, cycle)),
      waitingCount: await repos.ibPendingRepo.countPending(run.id),
      paused: run.status !== 'paused' ? null : run.holdReason === 'split-suspected' ? 'split' : 'owner',
    }, lang)
  })
}

/**
 * The orders of the newest message row (`MESSAGE_KINDS`: morning, resend or provisional) of the order day, else of today, per run; a run
 * without such a row, or whose row has no orders, adds nothing. Delivery is not read: this is the owner's fallback. When the row is today's,
 * the block ends with the line the orders message has for a take-profit of today that the app counts (the parts read as `/status` reads them, the next cycle opened first).
 */
export function ibOrdersBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, orderDate: ISODate): Promise<string[]> {
  return liveBlocks(repos, 'orders', async (run) => {
    const head = (await repos.ibDayLogRepo.latestForDate(run.id, orderDate, MESSAGE_KINDS))
      ?? (orderDate === today ? null : await repos.ibDayLogRepo.latestForDate(run.id, today, MESSAGE_KINDS))
    const row = await withTexts(repos.ibDayLogRepo, head)
    if (row === null) return null
    const orders: IbOrderDto[] = JSON.parse(row.ordersJson)
    if (orders.length === 0) return null
    const early = row.tradeDate === today ? await earlyToday(repos, run, today, orderDate) : undefined
    return renderIbOrdersBlock({ runId: run.id, ticker: run.ticker, date: row.tradeDate, orders: orders.map(lineOf), ...(early === undefined ? {} : { early }) }, lang)
  })
}

async function earlyToday(repos: IbLoadRepos, run: IbRunRow, today: ISODate, orderDate: ISODate): Promise<IbOrdersEarly | undefined> {
  const parts = await openedParts(run, repos, orderDate)
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return undefined
  const booked = bookedTakeProfitShares(parts.fills, today)
  return earlyOf({ date: today, ...assumedForPlan(assumption(parts, cycle), today), takeProfitBooked: booked > 0 }, booked)
}
