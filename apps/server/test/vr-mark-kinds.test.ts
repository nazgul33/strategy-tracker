import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { matchVrCapture } from '../src/domain/vr/capture-identity'
import { matchVrFills, type VrExisting, type VrMark } from '../src/domain/vr/capture-match'
import { editVrPending, listVrPending } from '../src/domain/vr/pending'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'
import { pressTools } from './vr-confirm-checked-fixture'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const img = (n: number) => ({ base64: Buffer.from(`screenshot-${n}`).toString('base64'), mime: 'image/png' })
const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: D, ...over })
const rung = (p: string, over: Partial<RawFill> = {}) => fill({ price: p, orderPrice: p, ...over })
const ex = (kind: VrExisting['kind'], shares: number, price: string, op: string | null, over: Partial<VrExisting> = {}): VrExisting =>
  ({ kind, side: 'buy', shares, price: parseUsd(price), filledOn: D, orderPrice: op === null ? null : parseUsd(op), ...(kind === 'booked' ? { source: 'capture' as const } : {}), ...over })
const mark = (kind: VrMark['kind'], price: string, on: string, shares: number, op: string | null): VrMark =>
  ({ kind, price: parseUsd(price), on, shares, orderPrice: op === null ? null : parseUsd(op) })
const markOfFill = (existing: VrExisting[], f: RawFill) => matchVrFills(existing, [f], TODAY).rows[0]!.mark

describe('what a mark cites: the matcher', () => {
  test('the same order price on the day: the booked, waiting or rejected entry, with its day, shares and order price', () => {
    for (const kind of ['booked', 'waiting', 'rejected'] as const) {
      expect(markOfFill([ex(kind, 5, '44.39', '44.39')], rung('44.30', { orderPrice: '44.39' }))).toEqual(mark(kind, '44.39', D, 5, '44.39'))
    }
  })

  test('the same fill under another known order price cites the entry', () => {
    expect(markOfFill([ex('booked', 3, '44.39', '44.39')], rung('44.39', { orderPrice: '43.66' }))).toEqual(mark('booked', '44.39', D, 3, '44.39'))
  })

  test('the same shares at another price, an order price unknown: the entry', () => {
    expect(markOfFill([ex('waiting', 3, '44.39', null)], fill({ price: '44.30' }))).toEqual(mark('waiting', '44.39', D, 3, null))
  })

  test('the same price at other shares, an order price unknown (mark C-prime): the entry', () => {
    expect(markOfFill([ex('booked', 3, '44.39', null)], fill({ shares: 8 }))).toEqual(mark('booked', '44.39', D, 3, null))
  })

  test('the same fill and order price on another day: near-day, citing the entry of the other day', () => {
    expect(markOfFill([ex('booked', 3, '44.39', '44.39', { filledOn: '2026-11-06' })], rung('44.39'))).toEqual(mark('near-day', '44.39', '2026-11-06', 3, '44.39'))
  })

  test('a buy priced beyond its own order price: impossible, citing the row itself', () => {
    expect(markOfFill([], fill({ price: '44.50', orderPrice: '44.39' }))).toEqual(mark('impossible', '44.50', D, 3, '44.39'))
  })

  test('two fills of one side, day and order price: the second is a twin, citing the first', () => {
    const rows = matchVrFills([], [rung('44.39'), rung('44.39', { shares: 4, price: '44.30' })], TODAY).rows
    expect(rows.map((r) => r.mark)).toEqual([null, mark('twin', '44.39', D, 3, '44.39')])
  })

  test('a fill of the order of an entry under another order price (near identity) cites the entry; an identity update cites the entry too', () => {
    const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }
    const entry = ex('waiting', 3, '44.39', '44.39', { id: 5, ...ID })
    const near = matchVrCapture([entry], [rung('43.60', { ...ID })], TODAY).rows[0]!
    expect(near.mark).toEqual(mark('waiting', '44.39', D, 3, '44.39'))
    const grown = matchVrCapture([ex('booked', 1, '44.39', '44.39', { id: 6, ...ID })], [rung('44.39', { shares: 3, ...ID })], TODAY).rows[0]!
    expect(grown.mark).toEqual(mark('booked', '44.39', D, 1, '44.39'))
  })

  test('each drop is tagged by identity or by the heuristic passes; a repeated row is a copy, naming nothing', () => {
    const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }
    const byId = matchVrCapture([ex('booked', 3, '44.39', '44.39', { id: 6, ...ID })], [rung('44.39', ID)], TODAY)
    expect(byId.drops.map((d) => d.by)).toEqual(['identity'])
    const byMatch = matchVrCapture([ex('booked', 3, '44.39', '44.39', { id: 6 })], [rung('44.39')], TODAY)
    expect(byMatch.drops.map((d) => d.by)).toEqual(['match'])
    const copies = matchVrCapture([], [rung('44.39', ID), rung('44.39', ID)], TODAY)
    expect([copies.rows.length, copies.copies.length, copies.drops.length]).toEqual([1, 1, 0])
  })
})

async function setup() {
  const h = makeFakes()
  const b = fakeRepos()
  const repos = { ...h.repos, captureRepo: b.repos.captureRepo }
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  const deps = { repos, today: TODAY }
  const take = (image: ReturnType<typeof img>, fills: RawFill[]) => ingestVrCapture(run, image, fills, deps)
  const rows = (status?: 'pending' | 'confirmed' | 'rejected') => repos.vrPendingRepo.listForRun(runId, status)
  return { h, repos, run, runId, deps, take, rows, ...pressTools({ run, runId, repos, deps }) }
}

describe('what a mark cites: stored, listed and edited', () => {
  test('an intake stores the kind, day, shares and order price next to the price', async () => {
    const s = await setup()
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: '2026-11-06', source: 'capture', orderPrice: 443_900n })
    await s.take(img(1), [rung('44.39')])
    expect((await s.rows('pending'))[0]).toMatchObject({ dupPrice: 443_900n, dupKind: 'near-day', dupOn: '2026-11-06', dupShares: 3, dupOrderPrice: 443_900n })
    const [view] = await listVrPending(s.run, s.deps)
    expect(view!.dupOf).toEqual({ price: 443_900n, kind: 'near-day', on: '2026-11-06', shares: 3, orderPrice: 443_900n })
  })

  test('a row stored before kinds were kept lists its price with a null kind', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([{ runId: s.runId, captureId: 9, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: D, dateRead: true, dupPrice: 443_900n, orderPrice: null }])
    const [view] = await listVrPending(s.run, s.deps)
    expect(view).toMatchObject({ dupPrice: 443_900n, dupOf: { price: 443_900n, kind: null, on: null, shares: null, orderPrice: null } })
  })

  test('a mark worked out at list time (a fill booked since) carries its kind, and a row the matcher would drop cites the booked fill', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([
      { runId: s.runId, captureId: 9, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: D, dateRead: true, dupPrice: null, orderPrice: null },
      { runId: s.runId, captureId: 9, side: 'buy', shares: 4, price: 450_000n, fee: null, filledOn: D, dateRead: true, dupPrice: null, orderPrice: 450_000n },
    ])
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: D, source: 'manual' })
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 4, price: 450_000n, fee: 0, filledOn: '2026-11-06', source: 'capture', orderPrice: 450_000n })
    const [a, b] = await listVrPending(s.run, s.deps)
    expect(a!.dupOf).toEqual({ price: 443_900n, kind: 'booked', on: D, shares: 3, orderPrice: null })
    expect(b!.dupOf).toEqual({ price: 450_000n, kind: 'near-day', on: '2026-11-06', shares: 4, orderPrice: 450_000n })
  })

  test('an edit that fixes the misread clears the mark; one that does not stores the mark it has now', async () => {
    const s = await setup()
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: D, source: 'capture', orderPrice: 443_900n })
    await s.take(img(1), [rung('44.39', { date: '2026-11-10' })])
    const [row] = await s.rows('pending')
    expect(row).toMatchObject({ dupKind: 'near-day', dupOn: D })
    await editVrPending(s.run, row!.id, { side: 'buy', shares: 3, price: '44.39', fee: '', filledOn: '2026-11-10', orderPrice: '44.39' }, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, row!.id)).toMatchObject({ dupPrice: 443_900n, dupKind: 'near-day', dupOn: D })
    await editVrPending(s.run, row!.id, { side: 'buy', shares: 3, price: '44.39', fee: '', filledOn: D, orderPrice: '44.39' }, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, row!.id)).toMatchObject({ dupPrice: 443_900n, dupKind: 'booked', dupOn: D })
    await editVrPending(s.run, row!.id, { side: 'buy', shares: 5, price: '45.00', fee: '', filledOn: '2026-11-03', orderPrice: '45.00' }, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, row!.id)).toMatchObject({ dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null })
  })

  test('an edit that fixes an impossible price clears the mark', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '44.50', orderPrice: '44.39' })])
    const [row] = await s.rows('pending')
    expect(row).toMatchObject({ dupPrice: 445_000n, dupKind: 'impossible', dupOn: D, dupShares: 3, dupOrderPrice: 443_900n })
    await editVrPending(s.run, row!.id, { side: 'buy', shares: 3, price: '44.30', fee: '', filledOn: D }, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, row!.id)).toMatchObject({ dupPrice: null, dupKind: null })
  })

  test('a twin keeps its mark through an edit that leaves it a twin', async () => {
    const s = await setup()
    await s.take(img(1), [rung('44.39'), rung('44.39', { shares: 4, price: '44.30' })])
    const rows = await s.rows('pending')
    const twin = rows.find((r) => r.dupKind === 'twin')!
    expect(twin).toBeDefined()
    await editVrPending(s.run, twin.id, { side: 'buy', shares: twin.shares, price: '44.30', fee: '0.50', filledOn: D }, s.deps)
    expect(await s.repos.vrPendingRepo.get(s.runId, twin.id)).toMatchObject({ dupKind: 'twin' })
  })
})

describe('a row marked for another day or an impossible price is hand-only in the view', () => {
  // 11-09 booked from screenshot A: 3 @ 44.39 and 3 @ 43.66; 11-10 has a real 3 @ 42.95; a second image of 11-09 read as 11-10.
  async function scenario() {
    const s = await setup()
    await s.take(img(1), [rung('44.39'), rung('43.66')])
    await s.pressAll()
    const real = await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 429_500n, fee: 0, filledOn: TODAY, source: 'manual', orderPrice: 429_500n })
    return { s, real }
  }
  const lefts = async (s: Awaited<ReturnType<typeof setup>>) => (await s.groups()).flatMap((g) => g.lines.flatMap((l) => (l.left ? [l.left] : [])))
  const markKinds = (v: { tags: { t: string; kind?: string | null }[] }) => v.tags.flatMap((t) => (t.t === 'mark' ? [t.kind] : []))

  test('both rows are marked near-day and hand-only, and the real fill of the day is a line of its own', async () => {
    const { s, real } = await scenario()
    await s.take(img(2), [rung('44.39', { date: TODAY }), rung('43.66', { date: TODAY })])
    expect((await s.rows('pending')).map((r) => r.dupKind)).toEqual(['near-day', 'near-day'])
    const left = await lefts(s)
    expect(left.map((v) => [v.handOnly, markKinds(v)])).toEqual([['marked', ['near-day']], ['marked', ['near-day']]])
    expect((await s.groups()).flatMap((g) => g.lines.flatMap((l) => (l.right ? [l.right.key] : [])))).toEqual([`R${real}`])
    expect(s.h.vr.fills).toHaveLength(3)
    expect(await s.rows('pending')).toHaveLength(2)
  })

  test('an impossible price is hand-only too, and a press of the other row books it and leaves the marked one waiting', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '44.50', orderPrice: '44.39' }), rung('43.66', { shares: 2 })])
    const left = await lefts(s)
    expect(left.map((v) => [v.handOnly, markKinds(v)])).toEqual([['marked', ['impossible']], [null, []]])
    const plain = left.find((v) => v.handOnly === null)!
    expect((await s.press({ [`${D}:buy`]: { take: [plain.key] } })).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0 }])
    expect((await s.rows('pending')).map((r) => r.dupKind)).toEqual(['impossible'])
  })

  test('a row a screenshot repeats (twin), or one marked against an entry of its own day, is booked when ticked', async () => {
    const s = await setup()
    await s.take(img(1), [rung('44.39'), rung('44.39', { shares: 4, price: '44.30' })])
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 2, deleted: 0 }])
  })

  test('a row stored before kinds were kept is marked with a null kind and books when ticked', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([{ runId: s.runId, captureId: 9, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: D, dateRead: true, dupPrice: 443_900n, orderPrice: null }])
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0 }])
  })
})

describe('the outcome names the fills the heuristic passes dropped', () => {
  test('a heuristic drop is named with its side, shares, price, day, order price and the kind of entry; an identity drop and a copy stay a count', async () => {
    const s = await setup()
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: D, source: 'capture', orderPrice: 443_900n })
    const ID = { orderType: '매수/LOC', orderedShares: 5, orderTime: '09:31:05' }
    await s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 5, price: 420_000n, fee: 0, filledOn: D, source: 'capture', orderPrice: 420_000n, ...ID })
    const out = await s.take(img(1), [rung('44.39'), rung('42.00', { shares: 5, ...ID }), rung('41.00', { shares: 2, orderType: '매수/LOC', orderedShares: 2, orderTime: '09:40:00' }), rung('41.00', { shares: 2, orderType: '매수/LOC', orderedShares: 2, orderTime: '09:40:00' })])
    expect(out).toEqual({
      waiting: 1, dropped: 3, possibleDuplicates: 0,
      droppedFills: [{ side: 'buy', shares: 3, price: '44.39', date: D, orderPrice: '44.39', kind: 'booked' }],
    })
  })

  test('no heuristic drop: no droppedFills key', async () => {
    const s = await setup()
    expect(await s.take(img(1), [rung('44.39')])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 0 })
  })
})
