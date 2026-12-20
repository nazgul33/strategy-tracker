import { describe, expect, test } from 'bun:test'
import type { ViewGroup, ViewLine } from '../src/domain/pending-view'
import { rejectVrPending } from '../src/domain/vr/pending'
import { vrPendingView, vrViewGroups } from '../src/domain/vr/pending-view'
import type { NewVrFill } from '../src/domain/vr/repo-types'
import { createRun } from './http-fakes'
import { newVrRun, seedCycle, vrSetup } from './vr-http-fixture'
import { setup } from './vr-pending-fixture'

type T = Awaited<ReturnType<typeof setup>>

const DAY = '2026-11-09'
const ID = { orderType: '매수', orderedShares: 10, orderPrice: 452_000n, orderTime: '09:31:00' }

const fill = (t: T, over: Partial<NewVrFill> = {}) =>
  t.s.f.repos.vrFillRepo.insert({ runId: t.id, side: 'buy', shares: 10, price: 451_500n, fee: 0, filledOn: DAY, source: 'manual', ...over })
const groups = (t: T, days?: readonly string[]) => vrViewGroups(t.run, t.deps, days)
const pair = (l: ViewLine) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]

describe('vrViewGroups', () => {
  test('groups by day and side, oldest first, buys before sells; a (day, side) with no waiting row has no group', async () => {
    const t = await setup()
    const sellLate = await t.seed({ side: 'sell', filledOn: '2026-11-09' })
    const buyLate = await t.seed({ filledOn: '2026-11-09' })
    const buyEarly = await t.seed({ filledOn: '2026-11-06' })
    await fill(t, { side: 'sell', filledOn: '2026-11-05' })
    const gs = await groups(t)
    expect(gs.map((g) => [g.key, g.day, g.side, g.runId])).toEqual([
      ['2026-11-06:buy', '2026-11-06', 'buy', t.id], ['2026-11-09:buy', '2026-11-09', 'buy', t.id], ['2026-11-09:sell', '2026-11-09', 'sell', t.id],
    ])
    expect(gs.map((g) => g.lines.map((l) => l.left?.key))).toEqual([[`L${buyEarly}`], [`L${buyLate}`], [`L${sellLate}`]])
    for (const g of gs) expect(g.version).toMatch(/^[0-9a-f]{16}$/)
    expect((await groups(t, ['2026-11-09'])).map((g) => g.key)).toEqual(['2026-11-09:buy', '2026-11-09:sell'])
  })

  test("the right side holds every fill of the run on the group's day and side, typed or from a screenshot, and no other", async () => {
    const t = await setup()
    await t.seed()
    const typed = await fill(t, { shares: 3, price: 440_000n })
    const shot = await fill(t, { shares: 4, price: 430_000n, source: 'capture' })
    await fill(t, { filledOn: '2026-11-08' })
    await fill(t, { side: 'sell', shares: 2, price: 460_000n })
    const [g] = await groups(t)
    const rights = g!.lines.flatMap((l) => (l.right === null ? [] : [l.right]))
    expect(rights.map((r) => [r.key, r.source]).sort()).toEqual([[`R${shot}`, 'screenshot'], [`R${typed}`, 'typed']].sort())
    expect(rights.every((r) => r.side === 'buy' && r.filledOn === DAY && r.disabled === null)).toBe(true)
  })

  test('a rejected row is not in the view; a waiting row with an image says so', async () => {
    const t = await setup()
    const kept = await t.seed({ captureId: 7 })
    const gone = await t.seed({ captureId: 8 }, false)
    await rejectVrPending(t.run, gone, t.deps)
    const lefts = (await groups(t)).flatMap((g) => g.lines.flatMap((l) => (l.left === null ? [] : [l.left])))
    expect(lefts.map((l) => l.key)).toEqual([`L${kept}`])
    expect(lefts[0]!.hasImage).toBe(true)
  })

  test('a row that updates a fill pairs with it by the ruling-14 link', async () => {
    const t = await setup()
    const old = await fill(t, { shares: 4, price: 451_500n, source: 'capture', ...ID })
    await t.s.f.repos.vrCaptureShownRepo.insertMany([{ captureId: 8, runId: t.id, filledOn: DAY, side: 'buy', fillId: old, updates: true }])
    const row = await t.seed({ captureId: 8, shares: 10, price: 451_500n, dupPrice: 451_500n, ...ID })
    const [g] = await groups(t)
    expect(g!.lines.map(pair)).toEqual([['update', `L${row}`, `R${old}`]])
    expect(g!.lines[0]!.left!.disabled).toBeNull()
  })

  test('a second row that updates the same fill finds it taken: it stays new and is hand only linked-elsewhere (W7)', async () => {
    const t = await setup()
    const old = await fill(t, { shares: 4, price: 451_500n, source: 'capture', ...ID })
    await t.s.f.repos.vrCaptureShownRepo.insertMany([8, 9].map((captureId) => ({ captureId, runId: t.id, filledOn: DAY, side: 'buy' as const, fillId: old, updates: true })))
    const first = await t.seed({ captureId: 8, shares: 7, price: 451_500n, ...ID })
    const second = await t.seed({ captureId: 9, shares: 10, price: 451_500n, ...ID })
    const [g] = await groups(t)
    const of = (id: number) => g!.lines.find((l) => l.left?.key === `L${id}`)!
    expect(of(first)).toMatchObject({ kind: 'update', right: { key: `R${old}` } })
    expect(of(second)).toMatchObject({ kind: 'new', right: null, left: { handOnly: 'linked-elsewhere', disabled: null } })
  })

  test('a row and a fill of one order identity pair as the same order by their order keys, with no link', async () => {
    const t = await setup()
    const row = await t.seed({ shares: 10, price: 451_500n, ...ID })
    const booked = await fill(t, { shares: 4, price: 440_000n, source: 'capture', ...ID })
    const [g] = await groups(t)
    expect(g!.lines.map(pair)).toEqual([['update', `L${row}`, `R${booked}`]])
    expect(g!.lines[0]!.left).toMatchObject({ orderPrice: 452_000n, orderType: '매수', orderedShares: 10 })
  })

  test('a row equal to a typed fill with no order price is same, both boxes greyed', async () => {
    const t = await setup()
    const row = await t.seed({ orderPrice: 452_000n, orderType: '매수', orderedShares: 10, orderTime: '09:31:00' })
    const typed = await fill(t)
    const [g] = await groups(t)
    expect(g!.lines.map(pair)).toEqual([['same', `L${row}`, `R${typed}`]])
    expect(g!.lines[0]!.left!.disabled).toBe('same')
    expect(g!.lines[0]!.right!.disabled).toBe('same')
  })

  test('a marked row on a new line is hand only; on an update line it is not', async () => {
    const t = await setup()
    const lone = await t.seed({ shares: 2, price: 436_600n, dupPrice: 436_600n, dupKind: 'booked', dupOn: DAY, dupShares: 2 })
    const [g] = await groups(t)
    const l = g!.lines[0]!
    expect(l.kind).toBe('new')
    expect(l.left).toMatchObject({ key: `L${lone}`, handOnly: 'marked' })
    expect(l.left!.tags).toContainEqual({ t: 'mark', price: 436_600n, kind: 'booked', on: DAY, shares: 2 })

    const cited = await setup()
    await cited.seed({ shares: 2, price: 436_600n, dupPrice: 436_600n, dupKind: 'booked', dupOn: DAY, dupShares: 2, dupOrderPrice: 440_000n })
    expect((await groups(cited))[0]!.lines[0]!.left!.tags).toContainEqual({ t: 'mark', price: 436_600n, kind: 'booked', on: DAY, shares: 2, orderPrice: 440_000n })

    const u = await setup()
    const old = await fill(u, { shares: 4, source: 'capture', ...ID })
    await u.s.f.repos.vrCaptureShownRepo.insertMany([{ captureId: 8, runId: u.id, filledOn: DAY, side: 'buy', fillId: old, updates: true }])
    await u.seed({ captureId: 8, shares: 10, dupPrice: 451_500n, ...ID })
    const update = (await groups(u))[0]!.lines[0]!
    expect(update.kind).toBe('update')
    expect(update.left!.handOnly).toBeNull()
    expect(update.left!.tags.some((x) => x.t === 'mark')).toBe(true)
  })

  test('a mark that cites a booked fill of the day the right side holds is explained: its row is no longer hand only (decision 14)', async () => {
    const t = await setup()
    const typedPrices = [440_000n, 430_000n, 420_000n]
    for (const price of typedPrices) await fill(t, { shares: 2, price })
    const mark = (over: Record<string, unknown>) => ({ dupKind: 'booked' as const, dupOn: DAY, dupShares: 2, ...over })
    const rows = {
      a: await t.seed({ shares: 2, price: 436_600n, dupPrice: 440_000n, ...mark({}) }),
      b: await t.seed({ shares: 2, price: 435_500n, dupPrice: 430_000n, ...mark({}) }),
      c: await t.seed({ shares: 2, price: 434_400n, dupPrice: 420_000n, ...mark({}) }),
      d: await t.seed({ shares: 2, price: 433_300n, dupPrice: 440_000n, ...mark({}) }),
      e: await t.seed({ shares: 2, price: 432_200n, dupPrice: 440_000n, ...mark({}) }),
      nearDay: await t.seed({ shares: 2, price: 410_000n, dupPrice: 440_000n, ...mark({ dupKind: 'near-day', dupOn: '2026-11-06' }) }),
      waiting: await t.seed({ shares: 2, price: 409_000n, dupPrice: 440_000n, ...mark({ dupKind: 'waiting' }) }),
      rejected: await t.seed({ shares: 2, price: 408_000n, dupPrice: 440_000n, ...mark({ dupKind: 'rejected' }) }),
      twin: await t.seed({ shares: 2, price: 407_000n, dupPrice: 440_000n, ...mark({ dupKind: 'twin' }) }),
      impossible: await t.seed({ shares: 2, price: 406_000n, dupPrice: 406_000n, ...mark({ dupKind: 'impossible' }) }),
      legacy: await t.seed({ shares: 2, price: 405_000n, dupPrice: 440_000n }),
      otherDay: await t.seed({ shares: 2, price: 404_000n, dupPrice: 440_000n, ...mark({ dupOn: '2026-11-06' }) }),
      gone: await t.seed({ shares: 2, price: 403_000n, dupPrice: 450_000n, ...mark({}) }),
      otherShares: await t.seed({ shares: 2, price: 402_000n, dupPrice: 440_000n, ...mark({ dupShares: 3 }) }),
    }
    const [g] = await groups(t)
    const left = (id: number) => g!.lines.find((l) => l.left?.key === `L${id}`)!.left!
    for (const k of ['a', 'b', 'c', 'd', 'e'] as const) {
      expect([k, left(rows[k]).handOnly]).toEqual([k, null])
      expect(left(rows[k]).tags).toContainEqual(expect.objectContaining({ t: 'mark', kind: 'booked', explained: true }))
    }
    for (const k of ['nearDay', 'waiting', 'rejected', 'twin', 'impossible', 'legacy', 'otherDay', 'gone', 'otherShares'] as const) {
      expect([k, left(rows[k]).handOnly]).toEqual([k, 'marked'])
      expect(left(rows[k]).tags.some((x) => x.t === 'mark' && x.explained === true)).toBe(false)
    }
    // the typed fills are tickable "booked only" or paired lines, never hand only (decision 16 spares typed fills)
    expect(g!.lines.flatMap((l) => (l.right === null ? [] : [l.right.handOnly]))).toEqual([null, null, null])
  })

  test("an explained mark needs the cited fill with the row's own shares: a partly booked order is not explained, a typed duplicate is", async () => {
    const t = await setup()
    await fill(t, { shares: 4, price: 440_000n })
    const mark = { dupPrice: 440_000n, dupKind: 'booked' as const, dupOn: DAY, dupShares: 4 }
    const partial = await t.seed({ shares: 10, price: 440_000n, ...mark })
    const partialOther = await t.seed({ shares: 10, price: 435_000n, ...mark })
    const duplicate = await t.seed({ shares: 4, price: 436_600n, ...mark })
    const [g] = await groups(t)
    const left = (id: number) => g!.lines.find((l) => l.left?.key === `L${id}`)!.left!
    const explained = (id: number) => left(id).tags.some((x) => x.t === 'mark' && x.explained === true)
    expect([partial, partialOther].map((id) => [left(id).handOnly, explained(id)])).toEqual([['marked', false], ['marked', false]])
    expect([left(duplicate).handOnly, explained(duplicate)]).toEqual([null, true])
  })

  test('a re-read of a booked screenshot fill with a misread order price is not explained (decision 14)', async () => {
    const t = await setup()
    await fill(t, { shares: 2, price: 440_000n, source: 'capture', ...ID, orderPrice: 441_000n })
    const mark = (dupPrice: bigint) => ({ dupPrice, dupKind: 'booked' as const, dupOn: DAY, dupShares: 2 })
    const reread = await t.seed({ shares: 2, price: 440_000n, ...ID, orderPrice: 442_000n, orderTime: '09:40:00', ...mark(440_000n) })
    const [g] = await groups(t)
    const left = (id: number) => g!.lines.find((l) => l.left?.key === `L${id}`)!.left!
    expect([left(reread).handOnly, left(reread).tags.some((x) => x.t === 'mark' && x.explained === true)]).toEqual(['marked', false])
    expect(g!.lines.find((l) => l.left?.key === `L${reread}`)!.kind).toBe('new')
  })

  test('a screenshot fill that pairs differs is hand only from-screenshot (decision 16)', async () => {
    const t = await setup()
    const row = await t.seed({ shares: 2, price: 436_600n })
    const shot = await fill(t, { shares: 2, price: 440_000n, source: 'capture' })
    const [g] = await groups(t)
    expect(g!.lines.map(pair)).toEqual([['differs', `L${row}`, `R${shot}`]])
    expect(g!.lines[0]!.right).toMatchObject({ source: 'screenshot', handOnly: 'from-screenshot' })
  })

  test('a mark whose fill is deleted is no longer explained: the version follows', async () => {
    const t = await setup()
    const typed = await fill(t, { shares: 2, price: 440_000n })
    await t.seed({ shares: 2, price: 436_600n, dupPrice: 440_000n, dupKind: 'booked', dupOn: DAY, dupShares: 2 })
    const [before] = await groups(t)
    expect(before!.lines[0]!.left!.handOnly).toBeNull()
    await t.s.f.repos.vrFillRepo.deleteById(t.id, typed)
    const [after] = await groups(t)
    expect(after!.lines[0]!.left!.handOnly).toBe('marked')
    expect(after!.version).not.toBe(before!.version)
  })

  test('a fill a screenshot booked is hand only on a booked only line; a typed fill is not; a paired fill is not (decision 16)', async () => {
    const t = await setup()
    const row = await t.seed({ shares: 10, price: 451_500n, ...ID })
    const paired = await fill(t, { shares: 4, price: 440_000n, source: 'capture', ...ID })
    const shot = await fill(t, { shares: 4, price: 430_000n, source: 'capture', ...ID, orderTime: '09:40:00', orderPrice: 431_000n })
    const typed = await fill(t, { shares: 3, price: 420_000n })
    const [g] = await groups(t)
    const rightOf = (id: number) => g!.lines.find((l) => l.right?.key === `R${id}`)!
    expect(g!.lines.find((l) => l.left?.key === `L${row}`)!.right?.key).toBe(`R${paired}`)
    expect(rightOf(paired)).toMatchObject({ kind: 'update', right: { handOnly: null } })
    expect(rightOf(shot)).toMatchObject({ kind: 'booked-only', right: { source: 'screenshot', handOnly: 'from-screenshot' } })
    expect(rightOf(typed)).toMatchObject({ kind: 'booked-only', right: { source: 'typed', handOnly: null } })
  })

  test('an undated row sits on its screenshot\'s day with the undated tag and is hand only', async () => {
    const t = await setup()
    await t.seed({ captureId: 7, filledOn: '2026-11-06' })
    const undated = await t.seed({ captureId: 7, filledOn: '2026-11-10', dateRead: false, shares: 2, price: 400_000n })
    const gs = await groups(t)
    expect(gs.map((g) => g.key)).toEqual(['2026-11-06:buy'])
    const l = gs[0]!.lines.find((x) => x.left?.key === `L${undated}`)!
    expect(l.left!.tags).toContainEqual({ t: 'undated', day: '2026-11-06', shot: 1, placed: true })
    expect(l.left!.handOnly).toBe('undated')
    expect(l.kind).toBe('new')
    expect(gs[0]!.shots).toEqual([{ ordinal: 1, captureId: 7, rows: 2 }])
  })

  test('an undated row of a screenshot whose dated rows span two days stays on its stored day', async () => {
    const t = await setup()
    await t.seed({ captureId: 7, filledOn: '2026-11-05' })
    await t.seed({ captureId: 7, filledOn: '2026-11-06' })
    const undated = await t.seed({ captureId: 7, filledOn: '2026-11-10', dateRead: false })
    const gs = await groups(t)
    expect(gs.map((g) => g.key)).toEqual(['2026-11-05:buy', '2026-11-06:buy', '2026-11-10:buy'])
    expect(gs[2]!.lines[0]!.left).toMatchObject({ key: `L${undated}`, handOnly: 'undated' })
    expect(gs[2]!.lines[0]!.left!.tags).toContainEqual({ t: 'undated', day: '2026-11-10', shot: 1, placed: false })
  })

  test('rows of three screenshots of one day are one group with shots 1, 2, 3 by capture id', async () => {
    const t = await setup()
    const c9 = await t.seed({ captureId: 9, price: 450_000n })
    const c5 = await t.seed({ captureId: 5, price: 440_000n })
    const c7 = await t.seed({ captureId: 7, price: 430_000n })
    const c7b = await t.seed({ captureId: 7, price: 420_000n })
    const gs = await groups(t)
    expect(gs).toHaveLength(1)
    expect(gs[0]!.shots).toEqual([{ ordinal: 1, captureId: 5, rows: 1 }, { ordinal: 2, captureId: 7, rows: 2 }, { ordinal: 3, captureId: 9, rows: 1 }])
    const shotOf = (id: number) => gs[0]!.lines.find((l) => l.left?.key === `L${id}`)!.left!.shot
    expect([shotOf(c5), shotOf(c7), shotOf(c7b), shotOf(c9)]).toEqual([1, 2, 2, 3])
  })

  test('a row dated after today is greyed after-today; a closed run greys every left row and right fill run-closed', async () => {
    const t = await setup()
    const future = await t.seed({ filledOn: '2026-11-12' })
    const gs = await groups(t)
    expect(gs[0]!.lines[0]!.left).toMatchObject({ key: `L${future}`, disabled: 'after-today' })

    const c = await setup()
    await c.seed()
    await fill(c)
    await fill(c, { shares: 3, price: 430_000n })
    await c.s.f.repos.vrRunRepo.updateStatus(c.id, 'closed')
    const closed = (await c.s.f.repos.vrRunRepo.get(c.id))!
    const [g] = await vrViewGroups(closed, c.deps)
    const sides = g!.lines.flatMap((l) => [l.left, l.right]).filter((s) => s !== null)
    expect(g!.lines.map((l) => l.kind)).toEqual(['same', 'booked-only'])
    expect(sides).toHaveLength(3)
    expect(sides.map((s) => s!.disabled)).toEqual(['run-closed', 'run-closed', 'run-closed'])
  })

  test("a day before the current cycle's start is shown with beforeCycle", async () => {
    const t = await setup()
    await seedCycle(t.s, t.id, { startDate: '2026-11-08', scheduledStart: '2026-11-08' })
    await t.seed({ filledOn: '2026-11-06' })
    await t.seed({ filledOn: '2026-11-09' })
    const gs = await groups(t)
    expect(gs.map((g) => [g.day, g.beforeCycle])).toEqual([['2026-11-06', true], ['2026-11-09', false]])
  })

  test("the version follows the group's figures and not the image flags", async () => {
    const t = await setup()
    const pid = await t.seed()
    const before = (await groups(t))[0]!
    await t.s.f.repos.captureImageRepo.deleteFor(7)
    const noImage = (await groups(t))[0]!
    expect(noImage.lines[0]!.left!.hasImage).toBe(false)
    expect(noImage.version).toBe(before.version)
    await t.s.f.repos.vrPendingRepo.update(t.id, pid, { side: 'buy', shares: 11, price: 451_500n, fee: null, filledOn: DAY })
    expect((await groups(t))[0]!.version).not.toBe(before.version)
  })

  test('vrPendingView answers today and the groups', async () => {
    const t = await setup()
    await t.seed()
    const answer = await vrPendingView(t.run, t.deps)
    expect(answer.today).toBe('2026-11-10')
    expect(answer.groups.map((g: ViewGroup) => g.key)).toEqual([`${DAY}:buy`])
  })
})

describe('GET /api/vr/runs/:id/pending/view', () => {
  test('answers { today, groups } with prices as strings; 404 for an unknown id or an IB run', async () => {
    const s = await vrSetup()
    const id = await newVrRun(s)
    await s.f.repos.vrPendingRepo.insertMany([{ runId: id, captureId: 7, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: 452_000n }])
    await s.f.repos.vrFillRepo.insert({ runId: id, side: 'buy', shares: 3, price: 440_000n, fee: 0, filledOn: DAY, source: 'manual' })
    const res = await s.req('GET', `/api/vr/runs/${id}/pending/view`)
    expect(res.status).toBe(200)
    expect(typeof res.body.today).toBe('string')
    expect(res.body.groups).toHaveLength(1)
    const g = res.body.groups[0]
    expect(g).toMatchObject({ key: `${DAY}:buy`, runId: id, day: DAY, side: 'buy', beforeCycle: false })
    expect(g.version).toMatch(/^[0-9a-f]{16}$/)
    const left = g.lines.find((l: { left: unknown }) => l.left !== null).left
    expect(left).toMatchObject({ price: '451500', orderPrice: '452000', shares: 10 })
    const right = g.lines.find((l: { right: unknown }) => l.right !== null).right
    expect(right).toMatchObject({ price: '440000', orderPrice: null, source: 'typed' })

    expect(await s.req('GET', '/api/vr/runs/999/pending/view')).toEqual({ status: 404, body: { error: 'not found' } })
    expect(await s.req('GET', '/api/vr/runs/abc/pending/view')).toEqual({ status: 404, body: { error: 'not found' } })
  })

  test('404 for a run of another strategy (an MR run has no vr_runs row, as an IB run has none)', async () => {
    const s = await vrSetup()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    expect(await s.req('GET', `/api/vr/runs/${mr}/pending/view`)).toEqual({ status: 404, body: { error: 'not found' } })
  })
})
