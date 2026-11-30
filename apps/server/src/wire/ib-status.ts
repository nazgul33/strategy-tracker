import type { ISODate } from '@st/core'
import { ibBooks } from '@st/strategies/infinite-buying'
import { renderIbOrdersBlock, renderIbStatus, type IbOrderLine } from '@st/telegram/ib'
import type { Lang } from '@st/telegram/i18n'
import { assumption } from '../domain/ib/assumed'
import { loadIbParts, type IbLoadRepos } from '../domain/ib/load'
import type { IbOrderDto } from '../domain/ib/order-wire'
import type { IbDayLogRow, IbRepos, IbRunRow } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { sliceOf } from '../domain/ib/slice'
import { openDays } from '../domain/ib/view'

// Reads are unlocked and never open a cycle, like VR's. A run whose block fails is logged and left out, so the other blocks still go out.
async function activeBlocks(repos: IbRepos, what: 'status' | 'orders', build: (run: IbRunRow) => Promise<string | null>): Promise<string[]> {
  const blocks: string[] = []
  for (const run of await repos.ibRunRepo.list()) {
    if (run.status !== 'active') continue
    try {
      const block = await build(run)
      if (block !== null) blocks.push(block)
    } catch (e) {
      console.error(`ib ${what} block failed:`, { runId: run.id }, String(e))
    }
  }
  return blocks
}

const todaysRow = (repos: IbRepos, run: IbRunRow, today: ISODate): Promise<IbDayLogRow | null> =>
  repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)

const lineOf = (o: IbOrderDto): IbOrderLine => ({ ...o, price: o.price === null ? null : BigInt(o.price) })

/**
 * The books of each active run's current cycle, what today's newest morning or resend row says about the day, how many assumed days
 * of that cycle are open and how many screenshot rows wait. `assumeBefore`: the order day the parts are loaded with.
 */
export function ibStatusBlocks(repos: IbRepos & IbLoadRepos, lang: Lang, today: ISODate, assumeBefore: ISODate): Promise<string[]> {
  return activeBlocks(repos, 'status', async (run) => {
    const parts = await loadIbParts(run, repos, assumeBefore)
    const cycle = parts.cycles.at(-1)
    if (!cycle) return null
    const slice = sliceOf(parts, cycle)
    const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
    const state = (await todaysRow(repos, run, today).then((r) => (r === null ? null : JSON.parse(r.stateJson)))) ?? {}
    return renderIbStatus({
      runId: run.id, ticker: run.ticker, shares: books.shares, cashCents: books.cashCents,
      kind: state.kind ?? null, reverseDay: state.reverseDay ?? 0, t: state.t ?? null, assumedDays: openDays(assumption(parts, cycle)),
      waitingCount: await repos.ibPendingRepo.countPending(run.id),
    }, lang)
  })
}

/** The orders of today's newest morning or resend row, per run; a run without such a row, or whose row has no orders, adds nothing. */
export function ibOrdersBlocks(repos: IbRepos, lang: Lang, today: ISODate): Promise<string[]> {
  return activeBlocks(repos, 'orders', async (run) => {
    const row = await todaysRow(repos, run, today)
    if (row === null) return null
    const orders: IbOrderDto[] = JSON.parse(row.ordersJson)
    return orders.length === 0 ? null : renderIbOrdersBlock({ runId: run.id, ticker: run.ticker, date: row.tradeDate, orders: orders.map(lineOf) }, lang)
  })
}
