import { describe, expect, spyOn, test } from 'bun:test'
import type { Bucket } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { answerAuto, splitView } from '../src/domain/run-split-answer'
import { applyingSplits, loadSplitHold } from '../src/domain/run-split-hold'
import { closeThroughAnswers } from '../src/domain/run-split-prefill'
import type { RunSplitAnswerRow } from '../src/domain/run-split-types'
import { cycleFillsThroughAnswers, cycleThroughAnswers, vrSplitsOf } from '../src/domain/vr/split-read'
import { askSplitHold } from '../src/wire/split-hold-ask'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { splitRunView, storedAnswerText } from '../src/wire/split-hold-text'
import { DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'
import { HEAD, setup } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'
import { makeSplitCalendarFake } from './split-calendar-fakes'

// A calendar entry of SOXL that lists the split but whose ratio could not be read.
const unread = (f: { cal: { rows: { numerator: number | null; denominator: number | null }[] } }) => {
  for (const r of f.cal.rows) Object.assign(r, { numerator: null, denominator: null })
}
const NO_RATIO = { numerator: null, denominator: null }
const OLD_CLOSE = { price: '50000', terms: 'old' }
const PREFILL_UNREAD = { sharesBefore: 45, close: OLD_CLOSE, sharesAfter: null, cashInLieuCents: null }
const edited = { effectiveOn: DAY, kind: 'edited', sharesBefore: 45, sharesAfter: 31, cashInLieuCents: 0 }

describe('a listed split whose ratio cannot be read holds the run', () => {
  test('the rule: an open entry with no ratio, or a zero side, holds from its day with a null ratio', () => {
    const cal = makeSplitCalendarFake()
    const run = { id: 1, ticker: 'XYZ', status: 'active' as const, createdAt: '2026-11-01 10:00:00' }
    for (const o of [{ numerator: null, denominator: null }, { numerator: 1, denominator: 0 }, { numerator: null, denominator: 10 }]) {
      const entries = cal.seed([{ ticker: 'XYZ', effectiveOn: '2026-12-08', ...o }])
      const out = applyingSplits({ run, holdFrom: '2026-11-15', today: '2026-12-10', entries, splits: [] })
      expect(out).toEqual([{ effectiveOn: '2026-12-08', ...NO_RATIO, recorded: false, source: 'calendar' }])
      cal.rows.length = 0
    }
  })

  test('a gone or dismissed entry with no ratio holds nothing, and neither does one dated after today', () => {
    const cal = makeSplitCalendarFake()
    const run = { id: 1, ticker: 'XYZ', status: 'active' as const, createdAt: '2026-11-01 10:00:00' }
    const entries = cal.seed([
      { ticker: 'XYZ', effectiveOn: '2026-12-08', numerator: null, missed: 2 }, { ticker: 'XYZ', effectiveOn: '2026-12-08', numerator: null, dismissedAt: 1 },
      { ticker: 'XYZ', effectiveOn: '2026-12-11', numerator: null },
    ])
    expect(applyingSplits({ run, holdFrom: '2026-11-15', today: '2026-12-10', entries, splits: [] })).toEqual([])
  })

  test('an active MR run is held: the hold has no ratio and the pre-fill carries the shares and the old close only', async () => {
    const m = await mrWorld()
    unread(m.f)
    const res = await m.call('GET', `/runs/${m.runId}/split`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ hold: { effectiveOn: DAY, ...NO_RATIO, recorded: false, source: 'calendar' }, prefill: PREFILL_UNREAD, answers: [] })
    expect((await m.call('GET', '/runs')).body[0].splitHold).toEqual({ effectiveOn: DAY, ...NO_RATIO })
  })

  test('a VR run whose splitHoldFrom covers it is held', async () => {
    const v = await vrWorld()
    unread(v.f)
    expect((await v.call('GET', `/runs/${v.runId}/split`)).body).toEqual({ hold: { effectiveOn: DAY, ...NO_RATIO, recorded: false, source: 'calendar' }, prefill: PREFILL_UNREAD, answers: [] })
    expect((await v.call('GET', '/vr/runs')).body[0].splitHold).toEqual({ effectiveOn: DAY, ...NO_RATIO })
    v.f.settings.splitHoldFrom = '2026-12-09'
    expect((await v.call('GET', `/runs/${v.runId}/split`)).body.hold).toBeNull()
  })

  test('with no stored close the pre-fill has a null close', async () => {
    const m = await mrWorld()
    unread(m.f)
    m.f.priceHistory.length = 0
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.prefill).toEqual({ ...PREFILL_UNREAD, close: null })
  })

  test('a readable hold carries the stored close and its terms', async () => {
    const m = await mrWorld()
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.prefill).toEqual({ sharesBefore: 45, close: OLD_CLOSE, sharesAfter: 4, cashInLieuCents: 2500 })
  })

  test('a close dated on the split day is given as it is stored, in the new terms, with or without a ratio', async () => {
    const m = await mrWorld()
    m.f.priceHistory.push({ ticker: 'SOXL', tradeDate: DAY, close: 500_000n })
    const NEW_CLOSE = { price: '500000', terms: 'new' }
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.prefill.close).toEqual(NEW_CLOSE)
    unread(m.f)
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.prefill).toEqual({ sharesBefore: 45, close: NEW_CLOSE, sharesAfter: null, cashInLieuCents: null })
  })

  test('a close before the split that the provider recorded is in the new terms', async () => {
    const m = await mrWorld()
    m.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: DAY, numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-12-08 00:00:00' })
    const p = (await m.call('GET', `/runs/${m.runId}/split`)).body.prefill
    expect(p.close).toEqual({ price: '50000', terms: 'new' })
  })
})

describe('answering a hold with no ratio', () => {
  test('Confirm is 422 split-ratio-needed and stores nothing', async () => {
    for (const w of [await mrWorld(), await vrWorld()]) {
      unread(w.f)
      const res = await w.call('POST', `/runs/${w.runId}/split-answers`, { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 0 })
      expect(res).toEqual({ status: 422, body: { error: 'split-ratio-needed' } })
      expect(w.f.runSplits.answers).toHaveLength(0)
    }
  })

  test('edited without a ratio is 422 split-ratio-needed and stores nothing', async () => {
    const m = await mrWorld()
    unread(m.f)
    expect(await m.call('POST', `/runs/${m.runId}/split-answers`, edited)).toEqual({ status: 422, body: { error: 'split-ratio-needed' } })
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.f.states.get(m.runId)!.cashCents).toBe(100_000)
  })

  test('edited with a ratio stores it and applies it: an MR run of 50 shares at 7 : 10 holds 35', async () => {
    const m = await mrWorld()
    unread(m.f)
    const state = m.f.states.get(m.runId)!
    state.buckets[3] = { index: 3, state: 'held', shares: 5, buyPrice: 1_000_000n, buyFeeCents: 0, filledOn: '2026-11-05' } as Bucket
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, { effectiveOn: DAY, kind: 'edited', sharesBefore: 50, numerator: 7, denominator: 10, sharesAfter: 35, cashInLieuCents: 120 })
    expect(res.status).toBe(201)
    expect(res.body.answer).toMatchObject({ kind: 'edited', numerator: 7, denominator: 10, sharesAfter: 35, cashInLieuCents: 120 })
    expect(m.f.runSplits.answers[0]).toMatchObject({ numerator: 7, denominator: 10 })
    expect(m.f.states.get(m.runId)!.buckets.reduce((n, b) => n + (b.state === 'held' ? b.shares : 0), 0)).toBe(35)
    expect(m.f.states.get(m.runId)!.cashCents).toBe(100_120)
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.hold).toBeNull()
  })

  test('a VR run takes the entered ratio and its books follow the figures', async () => {
    const v = await vrWorld()
    unread(v.f)
    expect((await v.call('POST', `/runs/${v.runId}/split-answers`, { ...edited, numerator: 7, denominator: 10 })).status).toBe(201)
    expect(v.f.runSplits.answers[0]).toMatchObject({ numerator: 7, denominator: 10, sharesAfter: 31 })
  })

  test('a readable hold keeps its own ratio when edited without one, and takes the entered one when given', async () => {
    const a = await mrWorld()
    await a.call('POST', `/runs/${a.runId}/split-answers`, { ...edited, sharesAfter: 4 })
    expect(a.f.runSplits.answers[0]).toMatchObject({ numerator: 1, denominator: 10 })
    const b = await vrWorld()
    await b.call('POST', `/runs/${b.runId}/split-answers`, { ...edited, sharesAfter: 4, numerator: 2, denominator: 19 })
    expect(b.f.runSplits.answers[0]).toMatchObject({ numerator: 2, denominator: 19 })
  })

  test('a ratio that is not two whole numbers of at least 1 is 400', async () => {
    const m = await mrWorld()
    unread(m.f)
    for (const bad of [{ numerator: 0, denominator: 10 }, { numerator: 7, denominator: 0 }, { numerator: 7.5, denominator: 10 }, { numerator: 7 }, { denominator: 10 }, { numerator: '7', denominator: '10' }]) {
      const res = await m.call('POST', `/runs/${m.runId}/split-answers`, { ...edited, ...bad })
      expect([res.status, JSON.stringify(bad)]).toEqual([400, JSON.stringify(bad)])
    }
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('the ratio entered is stored in lowest terms', async () => {
    const m = await mrWorld()
    unread(m.f)
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, { ...edited, numerator: 14, denominator: 20 })
    expect(res.status).toBe(201)
    expect(res.body.answer).toMatchObject({ numerator: 7, denominator: 10 })
    expect(m.f.runSplits.answers[0]).toMatchObject({ numerator: 7, denominator: 10 })
  })

  test('a part over MAX_SPLIT_PART in lowest terms, or equal parts, is refused 400 or 422 and stores nothing', async () => {
    const m = await mrWorld()
    unread(m.f)
    const post = (numerator: number, denominator: number) => m.call('POST', `/runs/${m.runId}/split-answers`, { ...edited, numerator, denominator })
    expect(await post(1_000_001, 1)).toEqual({ status: 400, body: { error: 'invalid numerator' } })
    expect(await post(1, 2_000_000)).toEqual({ status: 400, body: { error: 'invalid denominator' } })
    expect(await post(999_999, 1_000_000)).toMatchObject({ status: 201 })
    const again = await mrWorld()
    unread(again.f)
    const equal = await again.call('POST', `/runs/${again.runId}/split-answers`, { ...edited, numerator: 3, denominator: 3 })
    expect(equal).toEqual({ status: 422, body: { error: 'invalid-split-answer' } })
    expect(again.f.runSplits.answers).toHaveLength(0)
  })

  test('No split stores a null ratio and releases the hold; the MR state stays', async () => {
    const m = await mrWorld()
    unread(m.f)
    const before = JSON.stringify(m.f.states.get(m.runId), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    const res = await m.call('POST', `/runs/${m.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 })
    expect(res.status).toBe(201)
    expect(res.body.answer).toMatchObject({ kind: 'none', ...NO_RATIO, sharesAfter: null })
    expect(m.f.runSplits.answers[0]).toMatchObject({ kind: 'none', ...NO_RATIO })
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.hold).toBeNull()
    expect(JSON.stringify(m.f.states.get(m.runId), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(before)
    const v = await vrWorld()
    unread(v.f)
    expect((await v.call('POST', `/runs/${v.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 })).status).toBe(201)
    expect(v.f.runSplits.answers[0]).toMatchObject(NO_RATIO)
  })

  test('a run with no shares is answered by itself with a null ratio', async () => {
    const v = await vrWorld({}, 0)
    unread(v.f)
    const hold = (await loadSplitHold(v.f.repos, v.ref, TODAY)).hold!
    expect(hold).toMatchObject(NO_RATIO)
    const row = await answerAuto(v.f.repos, v.ref, hold, TODAY)
    expect(row).toMatchObject({ kind: 'auto', ...NO_RATIO, sharesAfter: 0, sharesBefore: 0 })
    expect((await loadSplitHold(v.f.repos, v.ref, TODAY)).hold).toBeNull()
    expect((await splitView(v.f.repos, v.ref, TODAY)).hold).toBeNull()
  })

  test('a take-back of a null-ratio answer holds the run again', async () => {
    const m = await mrWorld()
    unread(m.f)
    const id = (await m.call('POST', `/runs/${m.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 })).body.answer.id
    expect((await m.call('DELETE', `/runs/${m.runId}/split-answers/${id}`)).status).toBe(204)
    expect((await m.call('GET', `/runs/${m.runId}/split`)).body.hold).toMatchObject(NO_RATIO)
  })
})

describe('the readers of an answer skip a null ratio', () => {
  const answer = (o: Partial<RunSplitAnswerRow> = {}): RunSplitAnswerRow => ({
    id: 1, runId: 1, ticker: 'SOXL', effectiveOn: DAY, ...NO_RATIO, kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 0,
    stateBefore: null, createdAt: '2026-12-09 09:00:00', createdAtMs: 0, ...o,
  })
  const auto = answer({ kind: 'auto', sharesAfter: 0 })

  test('the VR books ignore it', async () => {
    expect(vrSplitsOf([answer(), auto])).toEqual([])
    const fills = [{ side: 'buy' as const, shares: 10, price: 1_000_000n, feeCents: 0, filledOn: '2026-11-02' }]
    expect(vrBooks(fills, [], vrSplitsOf([auto])).shares).toBe(10)
  })

  test('the VR cycle and its fills are read through nothing', () => {
    const cycle = { id: 1, runId: 1, createdAt: '2026-12-01 07:30:00', openShares: 100, buyLot: 5, sellLot: 5, prevClose: 400_000n } as Parameters<typeof cycleThroughAnswers>[0]
    expect(cycleThroughAnswers(cycle, [answer(), auto])).toEqual(cycle)
    const fills = [{ side: 'buy' as const, shares: 10, price: 1_000_000n, feeCents: 0, filledOn: '2026-11-02' }]
    expect(cycleFillsThroughAnswers(fills, cycle, [answer(), auto])).toEqual(fills)
  })

  test('a stored close is not adjusted by it', () => {
    const close = { date: '2026-12-07' as const, close: 50_000n }
    expect(closeThroughAnswers(close, [answer(), auto], [], TODAY)).toBe(50_000n)
  })
})

describe('the Telegram texts do not break on a null ratio', () => {
  test('the stored answer and the digest line name no number for it', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const m = await mrWorld()
      unread(m.f)
      await m.call('POST', `/runs/${m.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 })
      const text = await storedAnswerText(m.f.repos, m.ref, m.f.runSplits.answers[0]!, 'en')
      expect(text).toContain('no split')
      expect(text).not.toMatch(/null|undefined|NaN/)
      const view = await splitRunView(m.f.repos, m.ref, { effectiveOn: DAY, ...NO_RATIO })
      expect(view).toMatchObject({ runId: m.runId, ...NO_RATIO })
    } finally {
      log.mockRestore()
    }
  })
})

describe('the Telegram question and presses on a hold with no ratio', () => {
  test('no figures question is sent, and nothing is marked asked', async () => {
    const m = await mrWorld()
    unread(m.f)
    const sent: string[] = []
    const view = await splitView(m.f.repos, m.ref, TODAY)
    const deps = { repos: m.f.repos, notificationRepo: m.f.repos.notificationRepo, allowedChatIds: ['c1'], lang: 'en' as const, send: async (_c: string, text: string) => { sent.push(text) } }
    expect(await askSplitHold(deps, m.ref, view.hold!, view.prefill!)).toBe(false)
    expect(sent).toEqual([])
    expect(m.f.runSplits.asks.size).toBe(0)
  })

  test('a Confirm press stores nothing and answers the failure line; No split stores a null ratio', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const m = await mrWorld()
      unread(m.f)
      const sent: string[] = []
      const actions = makeSplitHoldActions({ repos: m.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
      await actions.onSplitHold('c1', `sp:c:${m.runId}:${DAY}:2500`)
      expect(m.f.runSplits.answers).toEqual([])
      expect(sent).toHaveLength(1)
      await actions.onSplitHold('c1', `sp:n:${m.runId}:${DAY}`)
      expect(m.f.runSplits.answers[0]).toMatchObject({ kind: 'none', ...NO_RATIO })
      expect(sent[1]).not.toMatch(/null|NaN/)
    } finally {
      log.mockRestore()
    }
  })
})

describe('the recorded-split notice with a hold that has no ratio', () => {
  const run = (id: number, name: string) => ({ id, name, ticker: 'TQQQ', status: 'active', createdAt: '2026-11-01 10:00:00' })
  const HELD = (list: string) => `MR and VR runs on it are held until you answer: ${list}. Answer on Telegram or on the run's page.`
  const SPLIT = { ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }

  test('a run held through an entry with no ratio is listed as held', async () => {
    const s = setup({ hold: {}, mr: [run(7, 'soxl-mr')], vr: [run(100001, 'soxl-vr')], calendar: { entries: [{ effectiveOn: '2026-12-08', numerator: null, denominator: null }] } })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [HEAD, HELD('#7 soxl-mr, #100001 soxl-vr')].join('\n')]])
  })

  test('a none answer without a ratio is named as no split; an auto answer without one stands as answered', async () => {
    const s = setup({
      hold: { answers: { 1: [{ effectiveOn: '2026-12-08', ...NO_RATIO, kind: 'none' }], 2: [{ effectiveOn: '2026-12-08', ...NO_RATIO, kind: 'auto' }], 3: [{ effectiveOn: '2026-12-09', ...NO_RATIO, kind: 'auto' }] } },
      mr: [run(1, 'None'), run(2, 'Auto'), run(3, 'Auto later')],
    })
    await s.notice(SPLIT, ctxOf(false))
    const text = s.sent[0]![1]
    expect(text).toContain('#1 None answered')
    expect(text).toContain('#2 Auto, #3 Auto later')
    expect(text).not.toMatch(/null|NaN|undefined/)
  })
})
