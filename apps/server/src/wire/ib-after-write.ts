import { renderIbBooksChanged } from '@st/telegram/ib'
import { langOf } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { dayChangeLocked, type IbDayChange } from '../domain/ib/day-change'
import { assumedLinesOf, logRow } from '../domain/ib/day-log'
import { looksFinished } from '../domain/ib/day-plan'
import { ibNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn, type SendTurn } from '../domain/send-turns'
import { broadcastNotice } from './broadcast'
import { deliveryOf, ibOrdersNotice } from './ib-orders'
import { sendWaitingOrders, type IbWaitingSendDeps } from './ib-waiting-send'

export type IbAfterWriteDeps = IbWaitingSendDeps
/** `sent`: the write gave the day skipped today its first orders; `differ`: the orders sent no longer match the books. */
export type IbOrdersAnswer = 'sent' | 'differ' | null

export const BOOKS_CHANGED_MARK = 'books-changed'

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
 * The claim takes the run's send turn (`takeSendTurn`), so the notice goes out behind the orders message it speaks of.
 * Never call it from a locked section of the same run. True when it was told now. Never throws.
 */
export async function noticeBooksChanged(run: IbRunRow, deps: IbAfterWriteDeps, opts: { stillCurrent?: () => boolean } = {}): Promise<boolean> {
  return (await compareAndTell(run, deps, opts)).told
}

/** `noticeBooksChanged`, which also answers whether `dayChange` did, told now or not. */
async function compareAndTell(run: IbRunRow, deps: IbAfterWriteDeps, opts: { stillCurrent?: () => boolean } = {}): Promise<{ differs: boolean; told: boolean }> {
  let differs = false
  let turn: SendTurn | undefined
  try {
    const { repos } = deps
    const { now, clock } = ibNowOf(deps)
    const read: IbPlanDeps = { repos, now, clock }
    const change = await withRunLock(run.id, async () => {
      const found = await dayChangeLocked(run, read)
      differs = found !== null
      if (found === null || (await repos.ibDayNoticeRepo.has(run.id, found.day.tradeDate, BOOKS_CHANGED_MARK))) return null
      if (opts.stillCurrent?.() === false) return null
      await repos.ibDayNoticeRepo.put(run.id, found.day.tradeDate, BOOKS_CHANGED_MARK)
      turn = takeSendTurn(repos.ibDayLogRepo, run.id)
      return found
    })
    if (change === null) return { differs, told: false }
    const { plan, day } = change
    let told = false
    try {
      await turn?.wait()
      told = await tellChanged(run, deps, change)
    } finally {
      turn?.done()
      if (!told) {
        try {
          await withRunLock(run.id, () => repos.ibDayNoticeRepo.remove(run.id, day.tradeDate, BOOKS_CHANGED_MARK))
        } catch (e) {
          console.error('[ib-orders-changed] mark not removed, the notice is not tried again for the day:', { runId: run.id, tradeDate: day.tradeDate }, String(e))
        }
      }
    }
    if (!told) return { differs, told }
    try {
      // The parts' cycle: a day is placed in a cycle by its rows, and the plan of now may be of the next one.
      await repos.ibDayLogRepo.insert({ ...logRow('changed', run.id, day.cycleSeq ?? change.cycleSeq, plan, clock()), ordersJson: '[]' })
    } catch (e) {
      console.error('[ib-orders-changed] log row not written:', { runId: run.id, tradeDate: day.tradeDate }, String(e))
    }
    return { differs, told }
  } catch (e) {
    console.error('[ib-orders-changed] notice failed:', { runId: run.id }, String(e))
    return { differs, told: false }
  }
}

/**
 * After any write of the owner's, under no lock: a day skipped today that the write unblocked gets its first orders (`sendWaitingOrders`, this
 * run only), else the plain notice. `label` names the write in the log lines. Never throws.
 */
export async function afterWrite(run: IbRunRow, deps: IbAfterWriteDeps, label: string): Promise<IbOrdersAnswer> {
  if ((await sendWaitingOrders(deps, run.ticker, [], label, new Set([run.id]))).has(run.id)) return 'sent'
  return (await compareAndTell(run, deps)).differs ? 'differ' : null
}

/** After the owner's answer to a split or a pair: the ticker's waiting orders, then the plain notice for each active run on it that was not sent. Never throws. */
export async function afterSplitAnswer(ticker: string, deps: IbAfterWriteDeps, label: string): Promise<void> {
  const sent = await sendWaitingOrders(deps, ticker, [], label)
  try {
    for (const run of await deps.repos.ibRunRepo.list()) {
      if (run.status === 'active' && normTicker(run.ticker) === normTicker(ticker) && !sent.has(run.id)) await noticeBooksChanged(run, deps)
    }
  } catch (e) {
    console.error(`ib orders after ${label} failed:`, normTicker(ticker), String(e))
  }
}
