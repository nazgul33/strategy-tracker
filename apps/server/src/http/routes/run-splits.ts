import { langOf, t } from '@st/telegram/i18n'
import { broadcastNotice } from '../../wire/broadcast'
import { Hono, type Context } from 'hono'
import { DomainError } from '@st/core'
import { MAX_SPLIT_PART } from '@st/market-data'
import { findSplitRun, splitView, takeBackSplit, type SplitAnswerInput, type SplitRunRef, type SplitView } from '../../domain/run-split-answer'
import { nyNowOf } from '../../domain/ib/order-day'
import { cancelListOf, type CancelList } from '../../domain/orders-out'
import type { RunSplitAnswerRow } from '../../domain/run-split-types'
import { fillsAfter } from '../../domain/run-split-view'
import { answerWithCycleKept, todayAfterAnswer } from '../../wire/split-hold-actions'
import { sharesNow } from '../../wire/split-hold-text'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { isSplitConflict } from '../split-conflict'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const KINDS = ['confirmed', 'edited', 'none'] as const

// the answer as the web gets it: the saved bucket layout of a take-back is the server's
const answerDto = ({ stateBefore: _stateBefore, ...rest }: RunSplitAnswerRow) => rest

const isInt = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min

/** The input of a POST body, or the name of the field that is wrong. */
function parseInput(body: any): { input: SplitAnswerInput } | { bad: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { bad: 'body' }
  if (typeof body.effectiveOn !== 'string' || !DATE_RE.test(body.effectiveOn)) return { bad: 'effectiveOn' }
  if (!(KINDS as readonly unknown[]).includes(body.kind)) return { bad: 'kind' }
  if (!isInt(body.sharesBefore, 0)) return { bad: 'sharesBefore' }
  // 0 is the count of a run that held no shares before the split; a run that held some is refused it (invalid-split-answer)
  if (body.kind === 'edited' && !isInt(body.sharesAfter, 0)) return { bad: 'sharesAfter' }
  // an edit may carry the ratio (after : before); both or neither, and a hold with no ratio refuses an edit without one (split-ratio-needed)
  if (body.kind === 'edited' && (body.numerator !== undefined || body.denominator !== undefined)) {
    if (!isInt(body.numerator, 1) || body.numerator > MAX_SPLIT_PART) return { bad: 'numerator' }
    if (!isInt(body.denominator, 1) || body.denominator > MAX_SPLIT_PART) return { bad: 'denominator' }
  }
  // a confirm names the cash the owner was shown, so that a pre-fill that moved since is split-stale, never stored silently
  if (body.kind !== 'none' && !isInt(body.cashInLieuCents, 0)) return { bad: 'cashInLieuCents' }
  // a confirm may name the count it showed too, checked the same way
  if (body.kind === 'confirmed' && body.sharesAfter !== undefined && !isInt(body.sharesAfter, 0)) return { bad: 'sharesAfter' }
  const input: SplitAnswerInput = { effectiveOn: body.effectiveOn, kind: body.kind, sharesBefore: body.sharesBefore }
  if (body.kind !== 'none' && body.sharesAfter !== undefined) input.sharesAfter = body.sharesAfter
  if (body.kind === 'edited' && body.numerator !== undefined) Object.assign(input, { numerator: body.numerator, denominator: body.denominator })
  if (body.kind !== 'none') input.cashInLieuCents = body.cashInLieuCents
  return { input }
}

/** One router for both strategies: the run id is a `strategy_runs` id, a mean reversion run's first, then a Value Rebalancing run's. */
export function runSplitsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const runOf = async (raw: string) => {
    const id = parseId(raw)
    return id === null ? null : findSplitRun(deps.repos, id)
  }
  const epochNow = () => Math.floor((deps.now?.() ?? new Date()).getTime() / 1000)
  const refuse = (c: Context, e: unknown) => {
    if (!(e instanceof DomainError)) throw e
    if (e.kind === 'split-answer-not-found') return c.json({ error: e.kind }, 404)
    return c.json({ error: e.kind }, isSplitConflict(e) ? 409 : 422)
  }

  /** What the page of a run a split stopped tells him to cancel; null when there is nothing to say. */
  const cancelOf = async (run: SplitRunRef, hold: SplitView['hold']): Promise<CancelList | null> => {
    if (run.status !== 'paused' || (hold === null && run.pauseCause !== 'split')) return null
    const list = await cancelListOf(deps.repos, run, nyNowOf(deps))
    return list.orders.length > 0 || list.unreadable ? list : null
  }

  r.get('/runs/:id/split', async (c) => {
    const run = await runOf(c.req.param('id'))
    if (!run) return c.json({ error: 'not found' }, 404)
    const { question, ...view } = await splitView(deps.repos, run, deps.today())
    const hold = view.hold === null ? null : { ...view.hold, question }
    return c.json(jsonBig({ ...view, hold, answers: view.answers.map(answerDto), cancel: await cancelOf(run, view.hold) }))
  })

  r.post('/runs/:id/split-answers', async (c) => {
    const run = await runOf(c.req.param('id'))
    if (!run) return c.json({ error: 'not found' }, 404)
    const parsed = parseInput(await c.req.json().catch(() => undefined))
    if ('bad' in parsed) return c.json({ error: `invalid ${parsed.bad}` }, 400)
    let stored: { answer: RunSplitAnswerRow; cycleKept: boolean }
    try {
      stored = await answerWithCycleKept(deps.repos, run, parsed.input, deps.today(), epochNow())
    } catch (e) {
      if (e instanceof DomainError && e.kind === 'split-fills-after') {
        return c.json({ error: e.kind, fillsAfter: await fillsAfter(deps.repos, run, parsed.input.effectiveOn) }, 409)
      }
      return refuse(c, e)
    }
    // `cycleKept` (VR): the latest cycle's V, band and Pool stay from the old count, which the web says as the Telegram reply does
    const kept = stored.cycleKept ? { cycleKept: true } : {}
    return c.json(jsonBig({ answer: answerDto(stored.answer), today: await todayAfterAnswer(deps.repos, deps.splitHooks, run.id, stored.answer.kind !== 'none'), ...kept }), 201)
  })

  r.delete('/runs/:id/split-answers/:answerId', async (c) => {
    const run = await runOf(c.req.param('id'))
    const answerId = parseId(c.req.param('answerId'))
    if (!run || answerId === null) return c.json({ error: 'not found' }, 404)
    try {
      await takeBackSplit(deps.repos, run, answerId, deps.today(), epochNow())
    } catch (e) {
      return refuse(c, e)
    }
    // VR re-sent its ladder after the answer and that message stays in the chat: say it no longer applies. MR's take-back cancels its orders by itself.
    if (run.strategy === 'vr') {
      const text = t('split-hold-taken-back', langOf(deps.live.lang), { ticker: run.ticker })
      await broadcastNotice({ allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }, run.id, text, { kind: 'split-hold-taken-back', extra: { answerId } })
    }
    return c.json({ shares: await sharesNow(deps.repos, run, await deps.repos.runSplitRepo.listForRun(run.id)) })
  })

  return r
}
