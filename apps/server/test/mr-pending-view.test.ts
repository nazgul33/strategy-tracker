import { describe, expect, spyOn, test } from 'bun:test'
import { mrPendingView, mrRunGroups } from '../src/domain/mr/pending-view'
import type { ViewGroup, ViewLine } from '../src/domain/pending-view'
import { groupVersion } from '../src/domain/pending-view'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { createApp } from '../src/http/app'
import { createRun, loginAs, makeDeps, makeFakes } from './http-fakes'
import { seedRead } from './read-seed'

const D = '2026-11-10' // makeDeps().today()
const SEED = { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: '2026-11-02' }, { shares: 10, buyPrice: '88.0000', filledOn: '2026-11-04' }] }
const ID = { orderType: '매도/LOC', orderedShares: 10, orderPrice: 965000n, orderPriceRead: true, orderTime: '09:31:00' }

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const newRun = (name: string, extra: Record<string, unknown> = {}) => createRun(app, auth, { name, ticker: 'AAPL', costPpm: 0, poolCents: 100000, ...extra })
  const runId = await newRun('r1', { seed: SEED })
  const deps = { repos: f.repos, today: D, defaultCostPpm: 700 } as const
  const run = (id = runId) => f.repos.runRepo.get(id).then((r) => r!)
  const groups = async (id = runId, days?: readonly string[]) => mrRunGroups(await run(id), deps, days)
  const pending = async (extra: Record<string, unknown> = {}, read: Partial<NewCaptureRead> | null = {}, id = runId) => {
    const row = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: D, status: 'pending', ...extra })
    if (read !== null) await seedRead(f.records.captureReadRepo, 'mr', row, { side: 'buy', shares: 10, price: 965000n, filledOn: D, ...read })
    return row
  }
  const fill = async (bucketIdx: number, over: Record<string, unknown> = {}, id = runId) => {
    await f.repos.fillRepo.insert({ runId: id, bucketIdx, side: 'buy', ticker: 'AAPL', shares: 10, price: 965000n, fee: 0, filledOn: D, source: 'manual', ...over } as any)
    return (await f.repos.fillRepo.listForRun(id)).at(-1)!.id
  }
  const correction = (fillId: number, over: Record<string, unknown> = {}, id = runId) =>
    f.repos.correctionRepo.insert({
      runId: id, fillId, captureId: null, side: 'buy', ticker: 'AAPL', bookedShares: 10, bookedFilledOn: D, bookedPrice: 965000n, bookedFee: 0, proposedPrice: 970000n, proposedFee: 5, ...over,
    })
  const get = async (path: string) => app.request(path, { headers: auth })
  return { f, app, auth, runId, newRun, deps, run, groups, pending, fill, correction, get }
}

type T = Awaited<ReturnType<typeof setup>>
const pair = (l: ViewLine) => [l.kind, l.left?.key ?? null, l.right?.key ?? null]
const one = (gs: ViewGroup[]) => gs[0]!

describe('mrPendingView and mrRunGroups', () => {
  test('groups by run, then day oldest first, buys before sells; runId filters', async () => {
    const t = await setup()
    const second = await t.newRun('r2')
    const sellLate = await t.pending({ side: 'sell', filledOn: '2026-11-09' }, { side: 'sell', filledOn: '2026-11-09' })
    const buyLate = await t.pending({ filledOn: '2026-11-09' }, { filledOn: '2026-11-09' })
    const buyEarly = await t.pending({ filledOn: '2026-11-06' }, { filledOn: '2026-11-06' })
    const other = await t.pending({}, {}, second)
    const answer = await mrPendingView(t.deps)
    expect(answer.today).toBe(D)
    expect(answer.runs.map((r) => [r.runId, r.name, r.ticker, r.status])).toEqual([[t.runId, 'r1', 'AAPL', 'active'], [second, 'r2', 'AAPL', 'active']])
    const total = (await t.f.repos.bucketRepo.loadState(t.runId)).buckets.length
    expect(answer.runs.map((r) => [r.costPpm, r.held])).toEqual([[0, { buckets: 2, total, shares: 20 }], [0, { buckets: 0, total, shares: 0 }]])
    expect(answer.runs[0]!.groups.map((g) => [g.key, g.day, g.side, g.runId])).toEqual([
      ['2026-11-06:buy', '2026-11-06', 'buy', t.runId], ['2026-11-09:buy', '2026-11-09', 'buy', t.runId], ['2026-11-09:sell', '2026-11-09', 'sell', t.runId],
    ])
    expect(answer.runs[0]!.groups.map((g) => g.lines.map((l) => l.left?.key))).toEqual([[`L${buyEarly}`], [`L${buyLate}`], [`L${sellLate}`]])
    expect(answer.runs[1]!.groups.map((g) => g.lines.map((l) => l.left?.key))).toEqual([[`L${other}`]])
    for (const g of answer.runs.flatMap((r) => r.groups)) expect(g.version).toMatch(/^[0-9a-f]{16}$/)
    expect((await mrPendingView(t.deps, second)).runs.map((r) => r.runId)).toEqual([second])
    expect((await mrPendingView(t.deps, 99)).runs).toEqual([])
    expect((await t.groups(t.runId, ['2026-11-09'])).map((g) => g.key)).toEqual(['2026-11-09:buy', '2026-11-09:sell'])
  })

  test('a run whose state cannot be read has no holdings in its head', async () => {
    const t = await setup()
    await t.pending()
    t.f.repos.bucketRepo.loadState = async () => { throw new Error('down') }
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await mrPendingView(t.deps)).runs[0]!.held).toBeNull()
      expect(error).toHaveBeenCalledWith('pending bucket state failed:', { runId: t.runId }, 'Error: down')
    } finally {
      error.mockRestore()
    }
  })

  test('a run with no waiting row and no open correction is not listed', async () => {
    const t = await setup()
    await t.newRun('quiet')
    expect((await mrPendingView(t.deps)).runs).toEqual([])
  })

  test('the page reads the waiting rows and the open corrections once for all its runs', async () => {
    const t = await setup()
    const second = await t.newRun('r2')
    await t.pending()
    await t.pending({}, {}, second)
    const counts = { listPending: 0, listOpen: 0 }
    const listPending = t.f.repos.pendingRepo.listPending.bind(t.f.repos.pendingRepo)
    const listOpen = t.f.repos.correctionRepo.listOpen.bind(t.f.repos.correctionRepo)
    t.f.repos.pendingRepo.listPending = () => { counts.listPending++; return listPending() }
    t.f.repos.correctionRepo.listOpen = () => { counts.listOpen++; return listOpen() }
    const answer = await mrPendingView(t.deps)
    expect(answer.runs.map((r) => [r.runId, r.groups.length])).toEqual([[t.runId, 1], [second, 1]])
    expect(counts).toEqual({ listPending: 1, listOpen: 1 })
  })

  test('the right side holds the run\'s fills of the day and side, with their bucket and source', async () => {
    const t = await setup()
    await t.pending()
    const typed = await t.fill(3, { shares: 3, price: 900000n })
    const shot = await t.fill(4, { shares: 4, price: 800000n, source: 'capture' })
    await t.fill(5, { filledOn: '2026-11-09' })
    await t.fill(6, { side: 'sell' })
    const rights = one(await t.groups()).lines.flatMap((l) => (l.right === null ? [] : [l.right]))
    expect(rights.map((r) => [r.key, r.source, r.bucket, r.disabled, r.notAlone]).sort()).toEqual([[`R${shot}`, 'screenshot', 4, null, null], [`R${typed}`, 'typed', 3, null, null]].sort())
  })

  test('a fill a screenshot booked is hand only on a booked only or differs line; a typed or seed fill is not (decision 16)', async () => {
    const t = await setup()
    await t.pending()
    const near = await t.fill(2, { shares: 3, price: 960000n, source: 'capture' })
    const shot = await t.fill(3, { shares: 4, price: 800000n, source: 'capture' })
    const typed = await t.fill(4, { shares: 3, price: 900000n })
    const seed = await t.fill(5, { shares: 2, price: 700000n, source: 'seed' })
    const lines = one(await t.groups()).lines
    const rightLine = (id: number) => lines.find((l) => l.right?.key === `R${id}`)!
    expect(rightLine(near)).toMatchObject({ kind: 'differs', right: { source: 'screenshot', handOnly: 'from-screenshot' } })
    expect(rightLine(shot)).toMatchObject({ kind: 'booked-only', right: { source: 'screenshot', handOnly: 'from-screenshot' } })
    expect(rightLine(typed)).toMatchObject({ kind: 'booked-only', right: { source: 'typed', handOnly: null } })
    expect(rightLine(seed)).toMatchObject({ kind: 'booked-only', right: { source: null, handOnly: null } })
  })

  test('a row equal to a booked fill is same, both boxes greyed', async () => {
    const t = await setup()
    const row = await t.pending()
    const booked = await t.fill(2)
    const [line] = one(await t.groups()).lines
    expect(pair(line!)).toEqual(['same', `L${row}`, `R${booked}`])
    expect([line!.left!.disabled, line!.right!.disabled]).toEqual(['same', 'same'])
  })

  test('a row with a field not read is greyed missing; another ticker greyed ticker-mismatch; after today; a closed run greys the row and every fill', async () => {
    const t = await setup()
    const noPrice = await t.pending({ price: 0n })
    const noShares = await t.pending({ shares: 0, price: 950000n })
    const noTicker = await t.pending({ ticker: '', price: 940000n })
    const other = await t.pending({ ticker: 'MSFT', price: 930000n })
    const future = await t.pending({ filledOn: '2026-11-11', price: 920000n })
    const fine = await t.pending({ price: 910000n })
    const lefts = new Map(one(await t.groups(t.runId, [D])).lines.map((l) => [l.left!.key, l.left!.disabled]))
    expect(lefts.get(`L${noPrice}`)).toBe('missing')
    expect(lefts.get(`L${noShares}`)).toBe('missing')
    expect(lefts.get(`L${noTicker}`)).toBe('missing')
    expect(lefts.get(`L${other}`)).toBe('ticker-mismatch')
    expect(lefts.get(`L${fine}`)).toBeNull()
    const [late] = await t.groups(t.runId, ['2026-11-11'])
    expect(late!.lines[0]!.left).toMatchObject({ key: `L${future}`, disabled: 'after-today' })
    const booked = await t.fill(2, { price: 100000n })
    await t.f.repos.runRepo.updateStatus(t.runId, 'closed')
    const closed = one(await t.groups(t.runId, [D]))
    expect(closed.lines.every((l) => (l.left ?? l.right)!.disabled === 'run-closed' || l.left === null)).toBe(true)
    expect(closed.lines.find((l) => l.left?.key === `L${fine}`)!.left!.disabled).toBe('run-closed')
    expect(closed.lines.find((l) => l.right?.key === `R${booked}`)!.right!.disabled).toBe('run-closed')
  })

  test('a side that is neither buy nor sell is greyed missing', async () => {
    const t = await setup()
    const row = await t.pending({ side: 'hold', price: 940000n }, { price: 940000n })
    const line = (await t.groups()).flatMap((g) => g.lines).find((l) => l.left?.key === `L${row}`)!
    expect(line.left!.disabled).toBe('missing')
  })

  test('an undated row still on its intake day is hand only on its screenshot\'s day; once edited to another date it is dated', async () => {
    const t = await setup()
    const intake = '2026-11-14' // the New York day of the fakes' createdAt, 2026-11-15 00:00:00 UTC
    const dated = await t.pending({ captureId: 7, filledOn: '2026-11-06', price: 970000n }, { captureId: 7, filledOn: '2026-11-06', price: 970000n })
    const undated = await t.pending({ captureId: 7, filledOn: intake, price: 960000n }, { captureId: 7, filledOn: null, price: 960000n })
    const alone = await t.pending({ captureId: 8, filledOn: intake, price: 950000n }, { captureId: 8, filledOn: null, price: 950000n })
    const gs = await t.groups()
    expect(gs.map((g) => g.key)).toEqual(['2026-11-06:buy', `${intake}:buy`])
    const onShotDay = gs[0]!.lines.find((l) => l.left!.key === `L${undated}`)!.left!
    expect(onShotDay).toMatchObject({ handOnly: 'undated', shot: 1, filledOn: intake })
    expect(onShotDay.tags).toContainEqual({ t: 'undated', day: '2026-11-06', shot: 1, placed: true })
    expect(gs[0]!.shots).toEqual([{ ordinal: 1, captureId: 7, rows: 2 }])
    expect(gs[0]!.lines.find((l) => l.left!.key === `L${dated}`)!.left!.handOnly).toBeNull()
    const stayed = gs[1]!.lines[0]!.left!
    expect(stayed).toMatchObject({ key: `L${alone}`, handOnly: 'undated' })
    expect(stayed.tags).toContainEqual({ t: 'undated', day: intake, shot: 1, placed: false })
    // greyed by the group's day: an undated row put on a future day cannot be booked
    await t.f.repos.pendingRepo.update(dated, { side: 'buy', shares: 10, price: 970000n, fee: null, filledOn: '2026-11-12' })
    expect((await t.groups(t.runId, ['2026-11-12']))[0]!.lines[0]!.left).toMatchObject({ key: `L${dated}`, disabled: 'after-today', handOnly: null })
    // an edit to another date makes the row dated: it stays on its own day, no longer hand only
    await t.f.repos.pendingRepo.update(undated, { side: 'buy', shares: 10, price: 960000n, fee: null, filledOn: '2026-11-08' })
    const edited = (await t.groups()).flatMap((g) => g.lines).find((l) => l.left!.key === `L${undated}`)!.left!
    expect(edited).toMatchObject({ handOnly: null, filledOn: '2026-11-08' })
    expect(edited.tags.some((x) => x.t === 'undated')).toBe(false)
  })

  test('an undated row with no capture is hand only, with the undated tag not placed', async () => {
    const t = await setup()
    const row = await t.pending({ filledOn: '2026-11-14' }, { filledOn: null })
    const left = one(await t.groups()).lines[0]!.left!
    expect(left).toMatchObject({ key: `L${row}`, handOnly: 'undated', shot: null })
    expect(left.tags).toContainEqual({ t: 'undated', day: '2026-11-14', shot: 0, placed: false })
  })

  test('a row with no read is dated and has no order key', async () => {
    const t = await setup()
    await t.pending({ filledOn: '2026-11-14' }, null)
    const left = one(await t.groups()).lines[0]!.left!
    expect(left).toMatchObject({ handOnly: null, edited: false, orderPrice: null, orderType: null, orderedShares: null })
  })

  test('the left side carries pick and needs-bucket; the version ignores them', async () => {
    const t = await setup()
    await t.f.repos.orderRepo.insertMany([
      { runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
      { runId: t.runId, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970000n, shares: 10, status: 'open' },
      { runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 1, limitPrice: 910000n, shares: 10, status: 'open' },
      { runId: t.runId, tradeDate: D, kind: 'stop_sell', bucketIdx: 1, limitPrice: 854000n, shares: 10, status: 'open' },
    ])
    const sell = await t.pending({ side: 'sell' }, { side: 'sell' })
    const g = one(await t.groups())
    const left = g.lines[0]!.left!
    expect(left.key).toBe(`L${sell}`)
    expect(left.tags).toContainEqual({ t: 'needs-bucket' })
    expect(left.pick!.needsBucket).toBe(true)
    expect(left.pick!.held).toEqual([
      { index: 0, shares: 10, buyPrice: 1000000n, boughtOn: '2026-11-02', target: 1030000n, stop: 970000n, matchesOrder: false },
      { index: 1, shares: 10, buyPrice: 880000n, boughtOn: '2026-11-04', target: 910000n, stop: 854000n, matchesOrder: false },
    ])
    expect(left.pick!.empty).toHaveLength(8)
    expect(left.bucket).toBeNull()
    const { version, ...body } = g
    expect(version).toBe(await groupVersion(body, 'mr'))
    // the same group without its choices has the same version, with them it would not for another strategy
    const bare = { ...body, lines: body.lines.map((l) => ({ ...l, left: { ...l.left!, pick: undefined, tags: l.left!.tags.filter((x) => x.t !== 'needs-bucket') } })) }
    expect(await groupVersion(bare, 'mr')).toBe(version)
    expect(await groupVersion(bare, 'vr')).not.toBe(await groupVersion(body, 'vr'))
  })

  test('matches-the-order and merge-hint are tags', async () => {
    const t = await setup()
    await t.f.repos.orderRepo.insertMany([
      { runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
      { runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 1, limitPrice: 965000n, shares: 10, status: 'open' },
    ])
    const sell = await t.pending({ side: 'sell', captureId: 3 }, { side: 'sell', captureId: 3, orderType: '매도/LOC', orderPrice: 965000n, orderPriceRead: true, orderedShares: 10 })
    const b1 = await t.pending({ captureId: 4, price: 900000n })
    const b2 = await t.pending({ captureId: 4, price: 890000n })
    const lone = await t.pending({ captureId: 5, price: 880000n })
    const gs = await t.groups()
    const tagsOf = (id: number) => gs.flatMap((g) => g.lines).find((l) => l.left?.key === `L${id}`)!.left!.tags.map((x) => x.t)
    expect(tagsOf(sell)).toContain('matches-order')
    expect(tagsOf(sell)).not.toContain('merge-hint')
    expect(tagsOf(b1)).toContain('merge-hint')
    expect(tagsOf(b2)).toContain('merge-hint')
    expect(tagsOf(lone)).not.toContain('merge-hint')
    expect(tagsOf(b1)).not.toContain('matches-order')
  })

  test('the order key matches a booked fill of the same order: a row and a fill of one order identity are one line, update', async () => {
    const t = await setup()
    const row = await t.pending({ side: 'sell', shares: 10, price: 965000n }, { side: 'sell', ...ID })
    const booked = await t.fill(1, { side: 'sell', shares: 4, price: 965000n, orderType: 'target', orderPrice: 965000n, orderedShares: 10, orderTime: '09:31:00' })
    const [line] = one(await t.groups()).lines
    expect(pair(line!)).toEqual(['update', `L${row}`, `R${booked}`])
    expect(line!.note).toEqual({ shares: [4, 10], fee: [0, null] })
    expect(line!.left!).toMatchObject({ orderPrice: 965000n, orderType: '매도/LOC', orderedShares: 10 })
  })

  test('a typed, priced sell with no order of its day still gets its choices, none marked', async () => {
    const t = await setup()
    await t.pending({ side: 'sell' }, { side: 'sell', ...ID })
    const left = one(await t.groups()).lines[0]!.left!
    expect(left.pick!.held.map((b) => [b.index, b.matchesOrder, b.target])).toEqual([[0, false, null], [1, false, null]])
    expect(left.tags.map((x) => x.t)).not.toContain('matches-order')
  })

  test('an edited row says so', async () => {
    const t = await setup()
    const row = await t.pending({ shares: 7 }, { shares: 10 })
    expect(one(await t.groups()).lines[0]!.left).toMatchObject({ key: `L${row}`, edited: true, shares: 7 })
    expect(one(await t.groups()).lines[0]!.left!.tags).toContainEqual({ t: 'edited' })
  })

  test('image flags follow the capture', async () => {
    const t = await setup()
    await t.pending({ captureId: 7 }, { captureId: 7 })
    await t.pending({ captureId: 8, price: 900000n }, { captureId: 8, price: 900000n })
    await t.f.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 } as any)
    await t.f.repos.captureImageRepo.setKeep(7)
    const lefts = one(await t.groups()).lines.map((l) => [l.left!.captureId, l.left!.hasImage, l.left!.imageKept])
    expect(lefts).toEqual([[7, true, true], [8, false, false]])
  })
})

describe('open corrections', () => {
  const lineOf = (g: ViewGroup, key: string) => g.lines.find((l) => l.left?.key === key)!

  test('a run with only an open correction appears', async () => {
    const t = await setup()
    const booked = await t.fill(2)
    const c = await t.correction(booked)
    const answer = await mrPendingView(t.deps)
    expect(answer.runs.map((r) => [r.runId, r.groups.map((g) => g.key)])).toEqual([[t.runId, [`${D}:buy`]]])
    expect(pair(answer.runs[0]!.groups[0]!.lines[0]!)).toEqual(['update', `C${c}`, `R${booked}`])
  })

  test('an open correction is an update line linking its fill', async () => {
    const t = await setup()
    const booked = await t.fill(2)
    const other = await t.fill(3, { price: 900000n })
    const c = await t.correction(booked, { proposedShares: 12, captureId: 5 })
    const g = one(await t.groups())
    const line = lineOf(g, `C${c}`)
    expect(pair(line)).toEqual(['update', `C${c}`, `R${booked}`])
    expect(line.left).toMatchObject({ side: 'buy', filledOn: D, shares: 12, price: 970000n, fee: 5, orderPrice: null, orderType: null, shot: 1, handOnly: null, disabled: null, edited: false })
    expect(line.right).toMatchObject({ key: `R${booked}`, bucket: 2, price: 965000n })
    expect(line.note).toMatchObject({ shares: [10, 12] })
    expect(g.lines.some((l) => l.right?.key === `R${other}` && l.kind === 'booked-only')).toBe(true)
    expect(g.shots).toEqual([{ ordinal: 1, captureId: 5, rows: 1 }])
  })

  test('a correction pairs with its own fill even when another fill equals its proposal; that fill stays booked only', async () => {
    const t = await setup()
    const a = await t.fill(2, { price: 965000n })
    const b = await t.fill(3, { price: 970000n })
    const c = await t.correction(a, { proposedPrice: 970000n, proposedFee: 0 })
    const g = one(await t.groups())
    expect(g.lines.map(pair).sort()).toEqual([['booked-only', null, `R${b}`], ['update', `C${c}`, `R${a}`]].sort())
    expect(g.lines.find((l) => l.right?.key === `R${b}`)!.right).toMatchObject({ disabled: null, notAlone: null })
  })

  test('a correction shows the fee its apply books: the proposed fee, else the fill\'s, else the booked fee', async () => {
    const t = await setup()
    const withFee = await t.fill(2, { fee: 7, price: 900000n })
    const c1 = await t.correction(withFee, { bookedFee: 7, bookedPrice: 900000n, proposedFee: 9 })
    const c2 = await t.correction(withFee, { bookedFee: 7, bookedPrice: 900000n, proposedFee: null, proposedPrice: 910000n })
    const c3 = await t.correction(404, { bookedFee: 3, bookedFilledOn: '2026-11-03', proposedFee: null })
    const gs = await t.groups()
    const fee = (key: string) => gs.flatMap((g) => g.lines).find((l) => l.left?.key === key)!.left!.fee
    expect(fee(`C${c1}`)).toBe(9)
    expect(fee(`C${c2}`)).toBe(7)
    expect(fee(`C${c3}`)).toBe(3)
  })

  test('the shares of a correction with none proposed are the fill\'s; a correction counts on its fill\'s day and side', async () => {
    const t = await setup()
    const booked = await t.fill(2, { side: 'sell', shares: 6, filledOn: '2026-11-06' })
    const c = await t.correction(booked, { side: 'sell', bookedShares: 6, bookedFilledOn: '2026-11-06', proposedPrice: 960000n })
    const [g] = await t.groups()
    expect([g!.key, g!.side, g!.day]).toEqual(['2026-11-06:sell', 'sell', '2026-11-06'])
    expect(lineOf(g!, `C${c}`).left).toMatchObject({ shares: 6, side: 'sell' })
  })

  test('a stale correction is greyed correction-stale; one whose fill is gone sits on its booked day and side', async () => {
    const t = await setup()
    const booked = await t.fill(2)
    const stale = await t.correction(booked, { bookedShares: 99 })
    const gone = await t.correction(404, { bookedFilledOn: '2026-11-03', side: 'sell' })
    const gs = await t.groups()
    expect(gs.map((g) => g.key)).toEqual(['2026-11-03:sell', `${D}:buy`])
    expect(lineOf(gs[1]!, `C${stale}`).left!.disabled).toBe('correction-stale')
    const goneLine = lineOf(gs[0]!, `C${gone}`)
    expect(goneLine).toMatchObject({ kind: 'new', right: null })
    expect(goneLine.left).toMatchObject({ disabled: 'correction-stale', side: 'sell', shares: 10 })
  })

  test('two open corrections on one fill: the first pairs update with the fill, the second has no fill and is greyed correction-unpaired', async () => {
    const t = await setup()
    const booked = await t.fill(2)
    // buys pair from the highest price down, so the dearer proposal takes the fill's link first
    const first = await t.correction(booked, { proposedPrice: 980000n })
    const second = await t.correction(booked, { proposedPrice: 970000n })
    const g = one(await t.groups())
    expect(g.lines.map(pair).sort()).toEqual([['new', `C${second}`, null], ['update', `C${first}`, `R${booked}`]].sort())
    expect(lineOf(g, `C${first}`).left!.disabled).toBeNull()
    expect(lineOf(g, `C${second}`).left).toMatchObject({ disabled: 'correction-unpaired' })
    expect(lineOf(g, `C${second}`).left!.handOnly).toBeNull()
  })

  test('a correction whose link would cross another link keeps its free fill on a line of its own and is hand only crossed, not greyed correction-unpaired', async () => {
    const t = await setup()
    const low = await t.fill(3, { price: 900000n })
    const high = await t.fill(4, { price: 990000n })
    // buys pair from the highest price down: C1 (0.98) takes the low fill, so C2 (0.97) cannot reach the high one without crossing it
    const first = await t.correction(low, { bookedPrice: 900000n, proposedPrice: 980000n })
    const second = await t.correction(high, { bookedPrice: 990000n, proposedPrice: 970000n })
    const g = one(await t.groups())
    expect(g.lines.map(pair).sort()).toEqual([['booked-only', null, `R${high}`], ['new', `C${second}`, null], ['update', `C${first}`, `R${low}`]].sort())
    expect(lineOf(g, `C${second}`).left).toMatchObject({ disabled: null, handOnly: 'crossed' })
  })

  test('a correction on a fill that is not the newest of its bucket has its right box notAlone not-last and its left box tickable', async () => {
    const t = await setup()
    const old = await t.fill(2)
    await t.fill(2, { filledOn: '2026-11-11', price: 900000n })
    const c = await t.correction(old)
    const line = lineOf(one(await t.groups(t.runId, [D])), `C${c}`)
    expect(line.kind).toBe('update')
    expect(line.left!.disabled).toBeNull()
    expect(line.right).toMatchObject({ key: `R${old}`, disabled: null, notAlone: 'not-last' })
  })

  test('a correction on the newest fill of its bucket has no notAlone', async () => {
    const t = await setup()
    await t.fill(2, { filledOn: '2026-11-08', price: 900000n })
    const newest = await t.fill(2)
    const c = await t.correction(newest)
    expect(lineOf(one(await t.groups(t.runId, [D])), `C${c}`).right).toMatchObject({ disabled: null, notAlone: null })
  })

  test('a correction on a closed run is greyed run-closed', async () => {
    const t = await setup()
    const booked = await t.fill(2)
    const c = await t.correction(booked)
    await t.f.repos.runRepo.updateStatus(t.runId, 'closed')
    expect(lineOf(one(await t.groups()), `C${c}`).left!.disabled).toBe('run-closed')
  })
})

describe('not-last', () => {
  async function bucketHistory(t: T) {
    const old = await t.fill(2, { filledOn: '2026-11-09', price: 900000n, shares: 5 })
    const newest = await t.fill(2, { filledOn: D, price: 800000n, shares: 5 })
    return { old, newest }
  }

  test('a differs line on a fill that is not the newest of its bucket is notAlone; the newest, on another day, is free', async () => {
    const t = await setup()
    await t.pending({ filledOn: '2026-11-09', price: 500000n }, { filledOn: '2026-11-09', price: 500000n })
    const { old, newest } = await bucketHistory(t)
    await t.pending({ price: 400000n }, { price: 400000n })
    const [early, late] = await t.groups()
    const oldLine = early!.lines.find((l) => l.right?.key === `R${old}`)!
    expect(oldLine.kind).toBe('differs')
    // the newest fill sits on another day: its box is free, the old one's is not alone
    expect(oldLine.right).toMatchObject({ bucket: 2, disabled: null, notAlone: 'not-last' })
    expect(late!.lines.find((l) => l.right?.key === `R${newest}`)!.right).toMatchObject({ bucket: 2, disabled: null, notAlone: null })
  })

  test('a booked-only fill that is not the newest of its bucket is greyed not-last with its bucket; the newest is free', async () => {
    const t = await setup()
    const old = await t.fill(2, { filledOn: D, price: 900000n, shares: 5 })
    const newest = await t.fill(2, { filledOn: D, price: 800000n, shares: 5 })
    await t.correction(newest, { proposedPrice: 790000n })
    // the correction pairs the newest; the old fill is alone on the right
    const g = one(await t.groups())
    const oldLine = g.lines.find((l) => l.right?.key === `R${old}`)!
    expect(oldLine.kind).toBe('booked-only')
    expect(oldLine.right).toMatchObject({ bucket: 2, disabled: 'not-last', notAlone: null })
    expect(g.lines.find((l) => l.right?.key === `R${newest}`)!.right).toMatchObject({ disabled: null, notAlone: null })
  })

  test('an update or differs line\'s right fill that is not the newest is notAlone not-last', async () => {
    const t = await setup()
    const old = await t.fill(2, { filledOn: D, price: 965000n, shares: 4, orderType: 'target', side: 'sell', orderPrice: 965000n, orderedShares: 10, orderTime: '09:31:00' })
    await t.fill(2, { filledOn: '2026-11-11', price: 800000n })
    const upd = await t.pending({ side: 'sell', shares: 10, price: 965000n }, { side: 'sell', ...ID })
    const differs = await t.pending({ side: 'sell', shares: 2, price: 700000n }, { side: 'sell', shares: 2, price: 700000n })
    const other = await t.fill(3, { side: 'sell', price: 700001n, shares: 2 })
    const g = one(await t.groups(t.runId, [D]))
    const u = g.lines.find((l) => l.left?.key === `L${upd}`)!
    expect(pair(u)).toEqual(['update', `L${upd}`, `R${old}`])
    expect(u.right).toMatchObject({ disabled: null, notAlone: 'not-last' })
    const d = g.lines.find((l) => l.left?.key === `L${differs}`)!
    expect(pair(d)).toEqual(['differs', `L${differs}`, `R${other}`])
    expect(d.right).toMatchObject({ disabled: null, notAlone: null })
  })
})

describe('GET /api/mr/pending/view', () => {
  test('answers { today, runs } and filters by runId', async () => {
    const t = await setup()
    const second = await t.newRun('r2')
    const row = await t.pending()
    await t.pending({}, {}, second)
    const all = await t.get('/api/mr/pending/view')
    expect(all.status).toBe(200)
    const body = await all.json()
    expect(body.today).toBe(D)
    expect(body.runs.map((r: any) => r.runId)).toEqual([t.runId, second])
    expect(body.runs[0].groups[0].lines[0].left.key).toBe(`L${row}`)
    expect(body.runs[0]).toMatchObject({ costPpm: 0, held: { buckets: 2, shares: 20 } })
    const filtered = await (await t.get(`/api/mr/pending/view?runId=${second}`)).json()
    expect(filtered.runs.map((r: any) => r.runId)).toEqual([second])
    expect((await (await t.get('/api/mr/pending/view?runId=99')).json()).runs).toEqual([])
    expect((await t.get('/api/mr/pending/view?runId=abc')).status).toBe(404)
  })

  test('a price arrives as a string, with the bucket index as stored', async () => {
    const t = await setup()
    await t.pending({ side: 'sell' }, { side: 'sell', orderPrice: 965000n, orderPriceRead: true })
    await t.pending({ price: 123_4500n }, { price: 123_4500n })
    await t.fill(3, { price: 123_4500n })
    const body = await (await t.get('/api/mr/pending/view')).json()
    const g = body.runs[0].groups.find((x: any) => x.side === 'sell')
    const left = g.lines[0].left
    expect(left.price).toBe('965000')
    expect(left.orderPrice).toBe('965000')
    expect(left.pick.held[0].buyPrice).toBe('1000000')
    const buys = body.runs[0].groups.find((x: any) => x.side === 'buy')
    const right = buys.lines.find((l: any) => l.right !== null).right
    expect(right.price).toBe('1234500')
    expect(right.bucket).toBe(3)
  })

  test('401 without a session', async () => {
    const t = await setup()
    expect((await t.app.request('/api/mr/pending/view')).status).toBe(401)
  })
})
