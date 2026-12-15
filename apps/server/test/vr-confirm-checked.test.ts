import { describe, expect, test } from 'bun:test'
import type { RawFill } from '@st/ingest'
import type { PressResult } from '../src/domain/pending-press'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { entryIdentity, vrEntryOf } from '../src/domain/vr/capture-identity'
import { editVrFill } from '../src/domain/vr/booking'
import { confirmCheckedVr } from '../src/domain/vr/confirm-checked'
import { confirmVrPending } from '../src/domain/vr/pending'
import { DAY, fill, idf, img, pressSetup } from './vr-confirm-checked-fixture'

const G = `${DAY}:buy`
const S = `${DAY}:sell`
const L = (id: number) => `L${id}`
const R = (id: number) => `R${id}`
const day0 = (r: PressResult, n = 0) => r.days[n]!

/** Runs `fn` with the image drop and the logger replaced: the log line of a failing drop is expected output. */
async function quiet<T>(fn: () => Promise<T>): Promise<{ out: T; logged: string[] }> {
  const logged: string[] = []
  const was = console.error
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')) }
  try { return { out: await fn(), logged } } finally { console.error = was }
}

describe('the VR press books, deletes, replaces and clears one day whole', () => {
  test('take books the ticked rows with their order identity and a confirmed decision each', async () => {
    const s = await pressSetup()
    await s.take(img(1), [idf({ price: '44.39' }), idf({ price: '44.00', orderPrice: '44.00', orderTime: '09:32:00' })])
    const [a, b] = await s.waiting()
    const res = await s.press({ [G]: { take: [L(a!.id), L(b!.id)] } })
    expect(res.ask).toBeNull()
    expect(res.days).toEqual([{ day: DAY, groups: [G], status: 'done', booked: 2, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [] }])
    expect((await s.fills()).map((f) => [f.shares, f.price, f.orderPrice, f.orderType, f.orderedShares, f.orderTime, f.source])).toEqual([
      [3, 443_900n, 443_900n, '매수/LOC', 3, '09:31:05', 'capture'], [3, 440_000n, 440_000n, '매수/LOC', 3, '09:32:00', 'capture'],
    ])
    expect(await s.waiting()).toEqual([])
    expect(s.h.records.decisions).toMatchObject([
      { outcome: 'confirmed', final: { price: 443_900n, orderPrice: 443_900n } }, { outcome: 'confirmed', final: { price: 440_000n, orderPrice: 440_000n } },
    ])
  })

  test('delete deletes the ticked fills; a fill before the cycle\'s start can be deleted', async () => {
    const s = await pressSetup()
    const old = await s.book('buy', 2, 400_000n, '2026-11-02')
    const keepFill = await s.book('buy', 3, 440_000n, DAY)
    const typed = await s.book('buy', 3, 441_000n, DAY)
    await s.row({ filledOn: '2026-11-02', price: 450_000n })
    await s.row({ price: 450_000n })
    const res = await s.press({ '2026-11-02:buy': { delete: [R(old)] }, [G]: { delete: [R(typed)] } })
    expect(res.days.map((d) => [d.day, d.status, d.booked, d.deleted])).toEqual([['2026-11-02', 'done', 0, 1], [DAY, 'done', 0, 1]])
    expect((await s.fills()).map((f) => f.id)).toEqual([keepFill])
    expect(await s.waiting()).toHaveLength(2)
    expect(s.h.records.decisions).toEqual([])
  })

  test('a ticked update deletes the fill and books the row in one write', async () => {
    const s = await pressSetup()
    const old = await s.book('buy', 4, 451_500n, DAY, { source: 'capture', orderPrice: 452_000n, orderType: '매수/LOC', orderedShares: 10, orderTime: '09:31:05' })
    await s.take(img(1), [fill({ shares: 10, price: '45.15', orderPrice: '45.20', orderType: '매수/LOC', orderedShares: 10, orderTime: '09:31:05' })])
    const [row] = await s.waiting()
    const [g] = await s.groups()
    expect(g!.lines.map((l) => l.kind)).toEqual(['update'])
    const res = await s.press({ [G]: { take: [L(row!.id)], delete: [R(old)] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1, deleted: 1 })
    expect((await s.fills()).map((f) => [f.id === old, f.shares, f.price])).toEqual([[false, 10, 451_500n]])
  })

  test('a same row is cleared with a confirmed decision of its own values; its typed fill with no identity gets the row\'s order price, type, ordered shares and time; shares, price and fee unchanged', async () => {
    const s = await pressSetup()
    const typed = await s.book('buy', 3, 443_900n, DAY)
    await s.take(img(1), [idf({ price: '44.39' })])
    const [row] = await s.waiting()
    const [g] = await s.groups()
    expect(g!.lines.map((l) => l.kind)).toEqual(['same'])
    const res = await s.press({})
    expect(day0(res)).toMatchObject({ status: 'done', booked: 0, deleted: 0, cleared: 1 })
    expect(await s.waiting()).toEqual([])
    expect((await s.repos.vrPendingRepo.get(s.runId, row!.id))!.status).toBe('confirmed')
    expect(await s.fills()).toEqual([expect.objectContaining({
      id: typed, shares: 3, price: 443_900n, fee: 0, source: 'manual', orderPrice: 443_900n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05',
    })])
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'confirmed', feeOverridden: false, final: { shares: 3, price: 443_900n, filledOn: DAY, fee: 0 } }])
    expect(s.images).toEqual([])
  })

  test('a market row cleared against a typed fill with an order price and no identity makes the fill\'s identity the row\'s: the order price becomes null', async () => {
    const s = await pressSetup()
    const typed = await s.book('buy', 3, 443_900n, DAY, { orderPrice: 452_000n })
    const row = await s.row({ price: 443_900n, orderPrice: null, orderType: '매수/MOC', orderedShares: 3, orderTime: '09:31:05' })
    const [g] = await s.groups()
    expect(g!.lines.map((l) => l.kind)).toEqual(['same'])
    const res = await s.press({})
    expect(day0(res)).toMatchObject({ status: 'done', cleared: 1 })
    const [fill] = await s.fills()
    expect(fill).toMatchObject({ id: typed, orderPrice: null, orderType: '매수/MOC', orderedShares: 3, orderTime: '09:31:05', shares: 3, price: 443_900n })
    const stored = (await s.repos.vrPendingRepo.get(s.runId, row))!
    expect(entryIdentity(vrEntryOf('booked')(fill!))).toBe(entryIdentity(vrEntryOf('waiting')(stored)))
    expect(entryIdentity(vrEntryOf('booked')(fill!))).not.toBeNull()
  })

  test('a same row with an empty order type has no identity, so nothing is stamped', async () => {
    const s = await pressSetup()
    const written: { stamp: unknown[] }[] = []
    const real = s.repos.vrPendingRepo.writeDay
    s.repos.vrPendingRepo.writeDay = (input) => { written.push(input); return real(input) }
    const typed = await s.book('buy', 3, 443_900n, DAY)
    await s.row({ orderType: '', orderedShares: 3, orderTime: '09:31:05' })
    expect(day0(await s.press({}))).toMatchObject({ status: 'done', cleared: 1 })
    expect(written[0]!.stamp).toEqual([])
    expect((await s.fills())[0]).toMatchObject({ id: typed, orderType: null, orderTime: null })
  })

  test('a same row whose fill already has an identity copies nothing', async () => {
    const s = await pressSetup()
    const written: unknown[] = []
    const real = s.repos.vrPendingRepo.writeDay
    s.repos.vrPendingRepo.writeDay = (input) => { written.push(input); return real(input) }
    const f = await s.book('buy', 3, 443_900n, DAY, { source: 'capture', orderPrice: 443_900n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' })
    await s.row({ price: 443_900n, orderPrice: 443_900n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' })
    const res = await s.press({})
    expect(day0(res)).toMatchObject({ status: 'done', cleared: 1 })
    expect(written).toMatchObject([{ clear: [{}], stamp: [] }])
    expect((await s.fills())[0]).toMatchObject({ id: f, orderTime: '09:31:05' })
  })

  test('two screenshots of one day both booked, no fill lost', async () => {
    const s = await pressSetup()
    const typed = await s.book('buy', 1, 430_000n, DAY)
    await s.take(img(1), [idf({ price: '44.39' }), idf({ price: '44.00', orderPrice: '44.00', orderTime: '09:32:00' })])
    await s.take(img(2), [idf({ price: '43.00', orderPrice: '43.00', orderTime: '09:33:00' }), idf({ price: '42.00', orderPrice: '42.00', orderTime: '09:34:00' })])
    const [g] = await s.groups()
    expect(g!.shots.map((x) => x.rows)).toEqual([2, 2])
    const res = await s.press({ [G]: { take: g!.lines.map((l) => l.left!.key) } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 4 })
    expect((await s.fills()).map((f) => f.id)).toContain(typed)
    expect(await s.fills()).toHaveLength(5)
    expect(await s.waiting()).toEqual([])
  })

  test('a 30-rung buy day read over three screenshots books every rung and loses no fill', async () => {
    const s = await pressSetup()
    const earlier = [await s.book('buy', 2, 500_000n, '2026-11-05'), await s.book('sell', 1, 520_000n, '2026-11-06')]
    const rung = (n: number): RawFill => {
      const price = (4400 - n * 10) / 100
      return fill({ shares: 1, price: price.toFixed(2), orderPrice: price.toFixed(2), orderType: '매수/LOC', orderedShares: 1, orderTime: `09:${String(10 + n).padStart(2, '0')}:00` })
    }
    const rungs = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rung(from + i))
    await s.take(img(1), rungs(1, 14))
    // one rung of the first screenshot is booked by the single confirm before the other two arrive: a same-day booked fill the press must leave alone
    const [first] = await s.waiting()
    const booked = await confirmVrPending(s.run, first!.id, s.deps)
    await s.take(img(2), rungs(10, 24))
    await s.take(img(3), rungs(20, 30))
    expect(await s.waiting()).toHaveLength(29)
    const gs = await s.groups()
    expect(gs).toHaveLength(1)
    // the booked fill is a known order of its own: it never pairs with a waiting row of another order (decision 15), so it stays `booked only`
    // and hand only (a screenshot booked it, decision 16); the press ticks the 29 rows and not the fill
    expect(gs[0]!.lines.filter((l) => l.left !== null)).toHaveLength(29)
    expect(gs[0]!.lines.filter((l) => l.kind === 'new' && l.left !== null)).toHaveLength(29)
    expect(gs[0]!.lines.filter((l) => l.right?.key === R(booked)).map((l) => [l.kind, l.right!.handOnly])).toEqual([['booked-only', 'from-screenshot']])
    expect(gs[0]!.shots).toHaveLength(3)
    const res = await s.press({ [G]: { take: gs[0]!.lines.filter((l) => l.left !== null).map((l) => l.left!.key) } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 29, deleted: 0, refused: [] })
    expect(await s.waiting()).toEqual([])
    const fills = await s.fills()
    expect(fills).toHaveLength(32)
    for (const id of [...earlier, booked]) expect(fills.map((f) => f.id)).toContain(id)
    const today = fills.filter((f) => f.filledOn === DAY)
    expect(today).toHaveLength(30)
    expect(new Set(today.map((f) => f.price)).size).toBe(30)
  })

  test('a ticked undated row is booked on the group\'s day; date_read stays false', async () => {
    const s = await pressSetup()
    await s.take(img(1), [fill({ date: '2026-11-06' }), fill({ date: undefined, price: '40.00' })])
    const [dated, undated] = await s.waiting()
    expect(undated!.dateRead).toBe(false)
    const res = await s.press({ '2026-11-06:buy': { take: [L(dated!.id), L(undated!.id)] } })
    expect(day0(res)).toMatchObject({ day: '2026-11-06', status: 'done', booked: 2 })
    expect((await s.fills()).map((f) => [f.filledOn, f.price])).toEqual([['2026-11-06', 443_900n], ['2026-11-06', 400_000n]])
    const stored = await s.repos.vrPendingRepo.get(s.runId, undated!.id)
    expect(stored).toMatchObject({ status: 'confirmed', dateRead: false, filledOn: '2026-11-10' })
  })

  test('the share check names its line by prefix and holds the others', async () => {
    const s = await pressSetup()
    const buy = await s.row({ shares: 3 })
    const sell = await s.row({ side: 'sell', shares: 5, price: 460_000n })
    const res = await s.press({ [G]: { take: [L(buy)] }, [S]: { take: [L(sell)] } })
    expect(day0(res)).toMatchObject({ status: 'refused', error: 'vr-negative-shares', booked: 0 })
    expect(day0(res).refused).toEqual([{ key: L(buy), error: 'pending-day-held', by: L(sell) }, { key: L(sell), error: 'vr-negative-shares' }])
    expect(await s.fills()).toEqual([])
    expect(await s.waiting()).toHaveLength(2)
    expect(s.h.records.decisions).toEqual([])
  })

  test('fill-date-in-future names its row', async () => {
    const s = await pressSetup()
    await s.row({ captureId: 7, filledOn: '2026-11-12' })
    const undated = await s.row({ captureId: 7, filledOn: '2026-11-10', dateRead: false, price: 400_000n })
    const typed = await s.book('buy', 1, 430_000n, '2026-11-12')
    const [g] = await s.groups()
    expect(g!.day).toBe('2026-11-12')
    const res = await s.press({ '2026-11-12:buy': { take: [L(undated)], delete: [R(typed)] } })
    expect(day0(res)).toMatchObject({ status: 'refused', error: 'fill-date-in-future' })
    expect(day0(res).refused).toEqual([{ key: R(typed), error: 'pending-day-held', by: L(undated) }, { key: L(undated), error: 'fill-date-in-future' }])
    expect(await s.fills()).toHaveLength(1)
  })

  test('a held split refuses a day with bookings split-held; an answered split refuses a delete-only day split-answered', async () => {
    const SPLIT_DAY = '2026-12-08'
    const held = await pressSetup({ today: '2026-12-10' })
    held.h.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    held.h.cal.seed([{ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 4, denominator: 1 }])
    const pre = await held.book('buy', 100, 400_000n, '2026-11-02')
    const split = await held.row({ filledOn: SPLIT_DAY, shares: 5, price: 100_000n })
    // the waiting row gives the day before the split a group, so its typed fill can be ticked for delete
    await held.row({ filledOn: '2026-11-02', price: 450_000n })
    const refused = await held.press({ [`${SPLIT_DAY}:buy`]: { take: [L(split)] } })
    expect(day0(refused)).toMatchObject({ status: 'refused', error: 'split-held', refused: [{ key: L(split), error: 'split-held' }] })
    expect(await held.fills()).toHaveLength(1)
    // a held run may still delete: only an answer refuses a delete-only day
    const deleted = await held.press({ '2026-11-02:buy': { delete: [R(pre)] } })
    expect(day0(deleted)).toMatchObject({ status: 'done', deleted: 1 })

    const answered = await pressSetup({ today: '2026-12-10' })
    answered.h.cal.seed([{ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 4, denominator: 1 }])
    const old = await answered.book('buy', 100, 400_000n, '2026-11-02')
    await answered.row({ filledOn: '2026-11-02', price: 450_000n })
    await answered.h.runSplits.runSplitRepo.insert({
      runId: answered.runId, ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 4, denominator: 1, kind: 'confirmed', sharesAfter: 400, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null,
    })
    const res = await answered.press({ '2026-11-02:buy': { delete: [R(old)] } })
    expect(day0(res)).toMatchObject({ status: 'refused', error: 'split-answered', refused: [{ key: R(old), error: 'split-answered' }] })
    expect(await answered.fills()).toHaveLength(1)
  })
})

describe('the VR press: stale, refused and later days', () => {
  test('a stale version writes nothing and the day is stale', async () => {
    const s = await pressSetup()
    const id = await s.row()
    const body = await s.bodyOf({ [G]: { take: [L(id)] } })
    await s.repos.vrPendingRepo.update(s.runId, id, { side: 'buy', shares: 4, price: 443_900n, fee: null, filledOn: DAY })
    const res = await confirmCheckedVr(s.run, body, s.deps)
    expect(day0(res)).toMatchObject({ status: 'stale', refused: [{ key: L(id), error: 'pending-view-changed' }], booked: 0 })
    expect(await s.fills()).toEqual([])
    expect(await s.waiting()).toHaveLength(1)
  })

  test('an unticked booked fill edited between the read and the press makes the day stale and writes nothing', async () => {
    const s = await pressSetup()
    const f = await s.book('buy', 1, 430_000n, DAY)
    const id = await s.row({ price: 450_000n })
    const body = await s.bodyOf({ [G]: { take: [L(id)] } })
    await editVrFill(s.run, f, { side: 'buy', shares: 1, price: '43.10', filledOn: DAY }, s.deps)
    const res = await confirmCheckedVr(s.run, body, s.deps)
    expect(day0(res)).toMatchObject({ status: 'stale', booked: 0, deleted: 0, cleared: 0 })
    expect((await s.fills()).map((x) => [x.id, x.price])).toEqual([[f, 431_000n]])
    expect(await s.waiting()).toHaveLength(1)
    expect(s.h.records.decisions).toEqual([])
  })

  test('a fill deleted between the read and the press makes the day stale', async () => {
    const s = await pressSetup()
    const f = await s.book('buy', 1, 430_000n, DAY)
    const id = await s.row({ price: 450_000n })
    const body = await s.bodyOf({ [G]: { take: [L(id)], delete: [R(f)] } })
    await s.repos.vrFillRepo.deleteById(s.runId, f)
    const res = await confirmCheckedVr(s.run, body, s.deps)
    expect(day0(res)).toMatchObject({ status: 'stale' })
    expect(await s.waiting()).toHaveLength(1)
  })

  test('a fill gone at the write itself is stale too, and the day writes nothing', async () => {
    const s = await pressSetup()
    const f = await s.book('buy', 1, 430_000n, DAY)
    const id = await s.row({ price: 450_000n })
    const real = s.repos.vrPendingRepo.writeDay
    s.repos.vrPendingRepo.writeDay = async (input) => { await s.repos.vrFillRepo.deleteById(s.runId, f); return real(input) }
    const res = await s.press({ [G]: { take: [L(id)], delete: [R(f)] } })
    expect(day0(res)).toMatchObject({ status: 'stale', booked: 0 })
    expect(await s.fills()).toEqual([])
    expect(await s.waiting()).toHaveLength(1)
    expect(s.h.records.decisions).toEqual([])
  })

  test('a refused day, then a later day done', async () => {
    const s = await pressSetup()
    const bad = await s.row({ side: 'sell', shares: 5, price: 460_000n })
    const good = await s.row({ filledOn: '2026-11-10', price: 440_000n })
    const res = await s.press({ [S]: { take: [L(bad)] }, '2026-11-10:buy': { take: [L(good)] } })
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[DAY, 'refused'], ['2026-11-10', 'done']])
    expect(await s.fills()).toHaveLength(1)
  })

  test('a buy group and a sell group of one day: the buy is written first and the sell\'s shares hold', async () => {
    const s = await pressSetup()
    const sell = await s.row({ side: 'sell', shares: 5, price: 460_000n })
    const buy = await s.row({ shares: 5, price: 440_000n })
    const body = await s.bodyOf({ [S]: { take: [L(sell)] }, [G]: { take: [L(buy)] } })
    expect(body.groups.map((g) => g.side)).toEqual(['buy', 'sell'])
    const res = await confirmCheckedVr(s.run, { ...body, groups: [...body.groups].reverse() }, s.deps)
    expect(res.days).toHaveLength(1)
    expect(day0(res)).toMatchObject({ status: 'done', booked: 2, groups: [G, S] })
    const fills = await s.fills()
    expect(fills.map((f) => f.side)).toEqual(['buy', 'sell'])
    expect(fills[0]!.id).toBeLessThan(fills[1]!.id)
    expect(await s.waiting()).toEqual([])
  })

  test('unticked rows stay waiting', async () => {
    const s = await pressSetup()
    const a = await s.row({ price: 440_000n })
    const b = await s.row({ price: 441_000n })
    const c = await s.row({ price: 442_000n })
    const res = await s.press({ [G]: { take: [L(b)] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1 })
    expect((await s.waiting()).map((r) => r.id)).toEqual([a, c])
  })

  test('a keep tick raises the keep flag in the day\'s write', async () => {
    const s = await pressSetup()
    await s.take(img(1), [idf({ price: '44.39' })])
    const [row] = await s.waiting()
    const res = await s.press({ [G]: { take: [L(row!.id)], keep: [L(row!.id)] } })
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1 })
    expect(s.images.map((i) => [i.captureId, i.keep])).toEqual([[row!.captureId, true]])
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'confirmed', captureId: row!.captureId }])
  })

  test('after a clear, the capture\'s other rows are not marked against the cleared row\'s fill', async () => {
    const s = await pressSetup()
    const typed = await s.book('buy', 3, 443_900n, DAY)
    const a = await s.row()
    const b = await s.row()
    const marks = async () => (await s.groups())[0]!.lines.flatMap((l) => (l.left === null ? [] : [[l.left.key, l.left.tags.some((t) => t.t === 'mark')] as const]))
    expect(await marks()).toEqual([[L(a), true], [L(b), true]])
    const res = await s.press({})
    expect(day0(res)).toMatchObject({ status: 'done', cleared: 1, booked: 0 })
    expect(await marks()).toEqual([[L(b), false]])
    expect((await s.fills()).map((f) => f.id)).toEqual([typed])
  })
})

describe('the VR press: images and the run', () => {
  test('a screenshot whose rows are all decided loses its image after the day', async () => {
    const s = await pressSetup()
    await s.take(img(1), [idf({ price: '44.39' }), idf({ price: '44.00', orderPrice: '44.00', orderTime: '09:32:00' })])
    await s.take(img(2), [idf({ price: '43.00', orderPrice: '43.00', orderTime: '09:33:00' })])
    const [a, b, c] = await s.waiting()
    expect(s.images).toHaveLength(2)
    await s.press({ [G]: { take: [L(a!.id), L(b!.id)] } })
    expect(s.images.map((i) => i.captureId)).toEqual([c!.captureId])
  })

  test('a failing image drop after the commit still reports the day done', async () => {
    const s = await pressSetup()
    await s.take(img(1), [idf({ price: '44.39' })])
    const [row] = await s.waiting()
    s.repos.captureImageRepo.deleteFor = async () => { throw new Error('disk gone') }
    const { out: res, logged } = await quiet(() => s.press({ [G]: { take: [L(row!.id)] } }))
    expect(day0(res)).toMatchObject({ status: 'done', booked: 1, refused: [] })
    expect(await s.fills()).toHaveLength(1)
    expect(logged.length).toBeGreaterThan(0)
  })

  test('one failing image drop does not skip the others', async () => {
    const s = await pressSetup()
    await s.take(img(1), [idf({ price: '44.39' })])
    await s.take(img(2), [idf({ price: '44.00', orderPrice: '44.00', orderTime: '09:32:00' })])
    const [a, b] = await s.waiting()
    const real = s.repos.captureImageRepo.deleteFor
    s.repos.captureImageRepo.deleteFor = async (id) => { if (id === a!.captureId) throw new Error('disk gone'); return real(id) }
    const { out: res, logged } = await quiet(() => s.press({ [G]: { take: [L(a!.id), L(b!.id)] } }))
    expect(day0(res)).toMatchObject({ status: 'done', booked: 2 })
    expect(s.images.map((i) => i.captureId)).toEqual([a!.captureId])
    expect(logged.length).toBeGreaterThan(0)
  })

  test('a close landing mid-press refuses the remaining days run-closed', async () => {
    const s = await pressSetup()
    const a = await s.row({ price: 440_000n })
    const b = await s.row({ filledOn: '2026-11-10', price: 441_000n })
    const c = await s.row({ filledOn: '2026-11-10', price: 442_000n, shares: 2 })
    const real = s.repos.vrPendingRepo.writeDay
    s.repos.vrPendingRepo.writeDay = async (input) => { const ids = await real(input); await s.repos.vrRunRepo.updateStatus(s.runId, 'closed'); return ids }
    const res = await s.press({ [G]: { take: [L(a)] }, '2026-11-10:buy': { take: [L(b), L(c)] } })
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[DAY, 'done'], ['2026-11-10', 'refused']])
    expect(res.days[1]).toMatchObject({ error: 'run-closed', refused: [{ key: L(b), error: 'run-closed' }, { key: L(c), error: 'run-closed' }] })
    expect(await s.fills()).toHaveLength(1)
  })
})
