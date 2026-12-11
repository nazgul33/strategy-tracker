import { Hono, type Context } from 'hono'
import { DomainError } from '@st/core'
import { answerSplit, findSplitRun, splitView, takeBackSplit, type SplitAnswerInput } from '../../domain/run-split-answer'
import type { RunSplitAnswerRow } from '../../domain/run-split-types'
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
  if (body.kind === 'edited') {
    if (!isInt(body.sharesAfter, 1)) return { bad: 'sharesAfter' }
    if (!isInt(body.cashInLieuCents, 0)) return { bad: 'cashInLieuCents' }
  }
  const input: SplitAnswerInput = { effectiveOn: body.effectiveOn, kind: body.kind, sharesBefore: body.sharesBefore }
  if (body.kind === 'edited') Object.assign(input, { sharesAfter: body.sharesAfter, cashInLieuCents: body.cashInLieuCents })
  if (body.kind === 'confirmed' && body.cashInLieuCents !== undefined) {
    if (!isInt(body.cashInLieuCents, 0)) return { bad: 'cashInLieuCents' }
    input.cashInLieuCents = body.cashInLieuCents
  }
  return { input }
}

/** One router for both strategies: the run id is a `strategy_runs` id, a mean reversion run's first, then a Value Rebalancing run's. */
export function runSplitsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const runOf = async (raw: string) => {
    const id = parseId(raw)
    return id === null ? null : findSplitRun(deps.repos, id)
  }
  const refuse = (c: Context, e: unknown) => {
    if (!(e instanceof DomainError)) throw e
    if (e.kind === 'split-answer-not-found') return c.json({ error: e.kind }, 404)
    return c.json({ error: e.kind }, isSplitConflict(e) ? 409 : 422)
  }

  r.get('/runs/:id/split', async (c) => {
    const run = await runOf(c.req.param('id'))
    if (!run) return c.json({ error: 'not found' }, 404)
    const view = await splitView(deps.repos, run, deps.today())
    return c.json(jsonBig({ ...view, answers: view.answers.map(answerDto) }))
  })

  r.post('/runs/:id/split-answers', async (c) => {
    const run = await runOf(c.req.param('id'))
    if (!run) return c.json({ error: 'not found' }, 404)
    const parsed = parseInput(await c.req.json().catch(() => undefined))
    if ('bad' in parsed) return c.json({ error: `invalid ${parsed.bad}` }, 400)
    let answer: RunSplitAnswerRow
    try {
      answer = await answerSplit(deps.repos, run, parsed.input, deps.today())
    } catch (e) {
      return refuse(c, e)
    }
    try {
      await deps.afterSplitAnswer?.(run.id)
    } catch (e) {
      console.error('after the split answer failed:', run.id, String(e))
    }
    return c.json(jsonBig({ answer: answerDto(answer) }), 201)
  })

  r.delete('/runs/:id/split-answers/:answerId', async (c) => {
    const run = await runOf(c.req.param('id'))
    const answerId = parseId(c.req.param('answerId'))
    if (!run || answerId === null) return c.json({ error: 'not found' }, 404)
    try {
      await takeBackSplit(deps.repos, run, answerId, deps.today())
    } catch (e) {
      return refuse(c, e)
    }
    return c.body(null, 204)
  })

  return r
}
