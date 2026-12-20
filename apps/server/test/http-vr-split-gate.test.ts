import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

const DAY = '2026-12-08'

// a TQQQ run on a calendar 4-for-1 of DAY, held from that day, with 100 shares bought on 2026-11-02
async function seed() {
  const f = makeFakes()
  const app = createApp({ ...makeDeps(f), today: () => '2026-12-10' })
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  const created = await req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })
  const runId = created.body.id as number
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f.cal.seed([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 4, denominator: 1 }])
  const base = `/api/vr/runs/${runId}`
  const fill = (side: 'buy' | 'sell', shares: number, filledOn: string) => req('POST', `${base}/fills`, { side, shares, price: '40.00', fee: '0.00', filledOn })
  const preSplit = async () => {
    const res = await fill('buy', 100, '2026-11-02')
    expect(res.status).toBe(201)
    return res.body.id as number
  }
  const answer = () => f.runSplits.runSplitRepo.insert({
    runId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 4, denominator: 1, kind: 'confirmed', sharesAfter: 400, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
  })
  const pend = async (over: Partial<NewVrPending> = {}) => {
    const [id] = await f.repos.vrPendingRepo.insertMany([{ runId, captureId: 7, side: 'buy', shares: 5, price: 100_000n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null, ...over }])
    return id!
  }
  return { f, app, auth, req, runId, base, fill, preSplit, answer, pend }
}

const SPLIT_HELD = { status: 409, body: { error: 'split-held' } }
const SPLIT_ANSWERED = { status: 409, body: { error: 'split-answered' } }

describe('http: the VR split gates answer 409', () => {
  test('POST fills on a held run: the split day and the day after are split-held, the day before books', async () => {
    const s = await seed()
    for (const day of [DAY, '2026-12-09']) expect(await s.fill('buy', 1, day)).toEqual(SPLIT_HELD)
    expect(s.f.vr.fills).toHaveLength(0)
    expect((await s.fill('buy', 1, '2026-12-07')).status).toBe(201)
  })

  test('POST fills after an answer: a pre-split date is split-answered, a later one books', async () => {
    const s = await seed()
    await s.preSplit()
    await s.answer()
    expect(await s.fill('buy', 3, '2026-12-04')).toEqual(SPLIT_ANSWERED)
    expect((await s.fill('buy', 1, '2026-12-09')).status).toBe(201)
    expect(s.f.vr.fills).toHaveLength(2)
  })

  test('vr-negative-shares reads the split-aware shares: a sell of 360 of 400 passes, 401 does not', async () => {
    const s = await seed()
    await s.preSplit()
    await s.answer()
    expect(await s.fill('sell', 401, '2026-12-09')).toEqual({ status: 422, body: { error: 'vr-negative-shares' } })
    expect((await s.fill('sell', 360, '2026-12-09')).status).toBe(201)
  })

  test('PUT and DELETE of a pre-split fill after an answer: split-answered', async () => {
    const s = await seed()
    const id = await s.preSplit()
    await s.answer()
    const put = await s.req('PUT', `${s.base}/fills/${id}`, { side: 'buy', shares: 90, price: '40.00', fee: '0.00', filledOn: '2026-11-02' })
    expect(put).toEqual(SPLIT_ANSWERED)
    expect(await s.req('DELETE', `${s.base}/fills/${id}`)).toEqual(SPLIT_ANSWERED)
    expect(s.f.vr.fills).toHaveLength(1)
  })

  test('PUT of a post-split fill: a date moved across the day is split-answered', async () => {
    const s = await seed()
    await s.preSplit()
    await s.answer()
    const post = (await s.fill('buy', 1, '2026-12-09')).body.id as number
    const put = await s.req('PUT', `${s.base}/fills/${post}`, { side: 'buy', shares: 1, price: '40.00', fee: '0.00', filledOn: '2026-12-07' })
    expect(put).toEqual(SPLIT_ANSWERED)
    expect((await s.req('PUT', `${s.base}/fills/${post}`, { side: 'buy', shares: 2, price: '40.00', fee: '0.00', filledOn: '2026-12-09' })).status).toBe(204)
  })

  test('a held run may delete a fill dated on or after the day (C8) but not edit it', async () => {
    const s = await seed()
    await s.preSplit()
    const late = await s.f.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 1, price: 400_000n, fee: 0, filledOn: DAY, source: 'manual' })
    const put = await s.req('PUT', `${s.base}/fills/${late}`, { side: 'buy', shares: 2, price: '40.00', fee: '0.00', filledOn: DAY })
    expect(put).toEqual(SPLIT_HELD)
    expect((await s.req('DELETE', `${s.base}/fills/${late}`)).status).toBe(204)
    expect(s.f.vr.fills).toHaveLength(1)
  })

  test('cash moves stay writable while held and after an answer', async () => {
    const s = await seed()
    await s.preSplit()
    const dep = { kind: 'deposit', amountCents: 5_000, movedOn: DAY }
    expect((await s.req('POST', `${s.base}/cash`, dep)).status).toBe(201)
    await s.answer()
    expect((await s.req('POST', `${s.base}/cash`, { ...dep, movedOn: '2026-11-05' })).status).toBe(201)
  })

  test('a none answer is not a gate', async () => {
    const s = await seed()
    await s.preSplit()
    await s.f.runSplits.runSplitRepo.insert({
      runId: s.runId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 4, denominator: 1, kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
    })
    expect((await s.fill('buy', 1, '2026-12-04')).status).toBe(201)
    expect((await s.fill('buy', 1, '2026-12-09')).status).toBe(201)
  })

  test('POST pending confirm-checked on a held run: the held day is refused split-held, the day before the split books', async () => {
    const s = await seed()
    const held = await s.pend()
    const before = await s.pend({ filledOn: '2026-12-07', captureId: 8 })
    const view = (await s.req('GET', `${s.base}/pending/view`)).body
    const groups = view.groups.map((g: { day: string; side: string; version: string; lines: { left: { key: string } }[] }) => ({
      day: g.day, side: g.side, version: g.version, take: g.lines.map((l) => ({ key: l.left.key })), delete: [], keep: [],
    }))
    expect(groups).toHaveLength(2)
    const res = await s.req('POST', `${s.base}/pending/confirm-checked`, { groups })
    expect(res.status).toBe(200)
    expect(res.body.days.map((d: { day: string; status: string; error?: string }) => [d.day, d.status, d.error])).toEqual([['2026-12-07', 'done', undefined], [DAY, 'refused', 'split-held']])
    expect([(await s.f.repos.vrPendingRepo.get(s.runId, held))!.status, (await s.f.repos.vrPendingRepo.get(s.runId, before))!.status]).toEqual(['pending', 'confirmed'])
    expect(s.f.vr.fills).toHaveLength(1)
  })

  test('POST pending confirm-checked after an answer: the pre-split day is refused split-answered, a later day books', async () => {
    const s = await seed()
    await s.preSplit()
    await s.answer()
    const old = await s.pend({ filledOn: '2026-12-04' })
    const post = await s.pend({ filledOn: '2026-12-09', captureId: 8 })
    const view = (await s.req('GET', `${s.base}/pending/view`)).body
    const groups = view.groups.map((g: { day: string; side: string; version: string; lines: { left: { key: string } }[] }) => ({
      day: g.day, side: g.side, version: g.version, take: g.lines.map((l) => ({ key: l.left.key })), delete: [], keep: [],
    }))
    expect(groups).toHaveLength(2)
    const res = await s.req('POST', `${s.base}/pending/confirm-checked`, { groups })
    expect(res.status).toBe(200)
    expect(res.body.days.map((d: { day: string; status: string; error?: string }) => [d.day, d.status, d.error])).toEqual([['2026-12-04', 'refused', 'split-answered'], ['2026-12-09', 'done', undefined]])
    expect([(await s.f.repos.vrPendingRepo.get(s.runId, old))!.status, (await s.f.repos.vrPendingRepo.get(s.runId, post))!.status]).toEqual(['pending', 'confirmed'])
  })
})

describe('C9: closes read through a calendar-only answer', () => {
  // 100 shares bought before a 1-for-10 of DAY; the answer is 10 shares; the stored close of the day before is still in the old terms ($5.00)
  async function answered() {
    const s = await seed()
    await s.preSplit()
    await s.f.runSplits.runSplitRepo.insert({
      runId: s.runId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 10, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
    })
    await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 50_000n }])
    return s
  }

  test('the VR detail’s E reads the stored $5.00 as $50.00', async () => {
    const s = await answered()
    const d = await s.req('GET', s.base)
    expect(d.status).toBe(200)
    expect(d.body.books.shares).toBe(10)
    expect(d.body.lastClose).toEqual({ date: '2026-12-07', close: '500000' })
    expect(d.body.books.evalCents).toBe(50_000)
  })

  test('once the provider has recorded the split the stored close is left alone', async () => {
    const s = await answered()
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: DAY, numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-12-08 12:00:00' })
    const d = await s.req('GET', s.base)
    expect(d.body.lastClose.close).toBe('50000')
  })

  test('the dashboard values the VR run at the converted close', async () => {
    const s = await answered()
    const d = await s.req('GET', '/api/dashboard')
    const row = d.body.groups[1].runs[0]
    expect(row).toMatchObject({ shares: 10, close: '500000', stockCents: 50_000 })
  })

  test('the dashboard values an MR run through its own answer', async () => {
    const s = await answered()
    const mrId = await createRun(s.app, s.auth, { name: 'mr', ticker: 'TQQQ', costPpm: 0, poolCents: 100 })
    s.f.states.get(mrId)!.buckets[0] = { index: 0, state: 'held', shares: 3, buyPrice: 500_000n, buyFeeCents: 0, filledOn: '2026-11-03' }
    await s.f.runSplits.runSplitRepo.insert({
      runId: mrId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 3, cashInLieuCents: 0, sharesBefore: 30, stateBefore: null,
    })
    const d = await s.req('GET', '/api/dashboard')
    expect(d.body.groups[0].runs[0]).toMatchObject({ close: '500000', stockCents: 15_000 })
  })
})
