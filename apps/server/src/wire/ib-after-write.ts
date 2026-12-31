import { renderIbBooksChanged } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { dayChangeLocked, type IbDayChange } from '../domain/ib/day-change'
import { assumedLinesOf, logRow } from '../domain/ib/day-log'
import { looksFinished } from '../domain/ib/day-plan'
import { ibNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { withRunLock } from '../domain/run-lock'
import { broadcastNotice } from './broadcast'
import { deliveryOf, ibOrdersNotice } from './ib-orders'
import type { IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterWriteDeps = IbWaitingSendDeps

const CHANGED = 'books-changed'

/** To every allowed chat. True when a chat got the whole notice, or, with no chat allowed, when its web copy was recorded. */
async function tellChanged(run: IbRunRow, deps: IbAfterWriteDeps, { plan, cycleSeq, day }: IbDayChange): Promise<boolean> {
  const lang = langOf(deps.lang)
  const ended = looksFinished(day, plan, cycleSeq)
  const unsettled = plan.blocked === 'unsettled'
  const view = { name: run.name, ticker: run.ticker, date: day.tradeDate, ended, ...(unsettled ? assumedLinesOf(plan) : {}) }
  const chunks = renderIbBooksChanged(view, lang)
  const text = unsettled ? ibOrdersNotice(run.id, chunks, plan, lang) : { record: chunks.join('\n'), send: chunks }
  const res = await broadcastNotice(
    { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
    run.id, text, { kind: 'ib-orders-changed', extra: { tradeDate: day.tradeDate } },
  )
  const delivery = deliveryOf(deps.allowedChatIds.length, res)
  return delivery === 'telegram' || (delivery === 'web' && res.recorded > 0)
}

/**
 * The plain notice: the day's stored orders no longer match the books (`dayChange`). They stay as sent; no part is written and nothing is sent
 * again. Once per run and day: the `books-changed` mark is claimed under the run lock before the send, and removed again when the notice reached
 * nobody, so that a later call tells it. A told notice writes a `changed` log row. `stillCurrent` is asked right before the claim.
 * Never call it from a locked section of the same run. True when it was told now. Never throws.
 */
export async function noticeBooksChanged(run: IbRunRow, deps: IbAfterWriteDeps, opts: { stillCurrent?: () => boolean } = {}): Promise<boolean> {
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const read: IbPlanDeps = { repos, now, clock }
    const change = await withRunLock(run.id, async () => {
      const found = await dayChangeLocked(run, read)
      if (found === null || (await repos.ibDayNoticeRepo.has(run.id, found.day.tradeDate, CHANGED))) return null
      if (opts.stillCurrent?.() === false) return null
      await repos.ibDayNoticeRepo.put(run.id, found.day.tradeDate, CHANGED)
      return found
    })
    if (change === null) return false
    const { plan, day } = change
    let told = false
    try {
      told = await tellChanged(run, deps, change)
    } finally {
      if (!told) {
        try {
          await withRunLock(run.id, () => repos.ibDayNoticeRepo.remove(run.id, day.tradeDate, CHANGED))
        } catch (e) {
          console.error('[ib-orders-changed] mark not removed, the notice is not tried again for the day:', { runId: run.id, tradeDate: day.tradeDate }, String(e))
        }
      }
    }
    if (!told) return false
    try {
      // The parts' cycle: a day is placed in a cycle by its rows, and the plan of now may be of the next one.
      await repos.ibDayLogRepo.insert({ ...logRow('changed', run.id, day.cycleSeq ?? change.cycleSeq, plan, clock()), ordersJson: '[]' })
    } catch (e) {
      console.error('[ib-orders-changed] log row not written:', { runId: run.id, tradeDate: day.tradeDate }, String(e))
    }
    return true
  } catch (e) {
    console.error('[ib-orders-changed] notice failed:', { runId: run.id }, String(e))
    return false
  }
}
