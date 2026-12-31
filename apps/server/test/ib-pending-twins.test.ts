import { describe, expect, test } from 'bun:test'
import type { RawFill } from '@st/ingest'
import type { IntakeCall } from '../src/domain/capture-reads'
import { ingestIbCapture } from '../src/domain/ib/capture'
import { settleAsAssumed, settleByHand } from '../src/domain/ib/settle'
import type { ViewGroup } from '../src/domain/pending-view'
import { fakeRepos } from './booking-fakes'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { A_DAY, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { L, pressTools, R } from './ib-confirm-checked-fixture'
import { insertLimitOnly } from './ib-plan-fixture'
import { bothBuys, confirmSetup, pair, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const lines = (g: ViewGroup) => g.lines.map(pair)
const img = (n: number) => ({ base64: Buffer.from(`ib-twins-${n}`).toString('base64'), mime: 'image/png' })
/** The intake of one screenshot, as `ib-capture-reads.test.ts` drives it: with its vision call, so each fill is recorded as a read. */
const intake = (t: ConfirmSetup, fills: readonly RawFill[]) => {
  const call: IntakeCall = { id: 1, positionOf: (f) => fills.indexOf(f) }
  return ingestIbCapture(t.run, img(1), fills, { repos: { ...t.f.repos, captureRepo: fakeRepos().repos.captureRepo }, today: WED, call })
}

describe('look-alike rows and fills stay apart unless the owner typed the fill (rule 4)', () => {
  test('(a) twins: two equal rows with no order price; the first press books one, the second is new, unmarked and ticked by New, and the next press books it', async () => {
    const t = await bothBuys()
    const p = pressTools(t)
    const first = await t.pending({ shares: 12, price: 300_000n })
    const second = await t.pending({ shares: 12, price: 300_000n }, false)
    expect((await p.press({ [A_DAY]: { take: [L(first)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    const [g] = await p.groups()
    expect(lines(g!)).toEqual([['new', L(second), null], ['booked-only', null, R(fill.id)]])
    const left = g!.lines[0]!.left!
    expect([left.handOnly, left.disabled, left.tags.some((x) => x.t === 'mark')]).toEqual([null, null, false])
    expect((await p.press({ [A_DAY]: { take: [L(second)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    expect(t.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.shares, f.price, f.orderKind])).toEqual([[12, 300_000n, 'main'], [12, 300_000n, 'average']])
  })

  test('(b) "Edit and book" booked main only; a period-fills screenshot of the two buys leaves one row, new and hand only marked beside it; a hand tick books it as a second fill', async () => {
    const t = await bothBuys()
    await settleByHand(t.run, A_DAY, { fills: [{ side: 'buy', shares: 12, price: '30.00', orderKind: 'main' }] }, t.deps)
    const main = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY } as const
    expect(await intake(t, [read, read])).toMatchObject({ waiting: 1, dropped: 1, possibleDuplicates: 1 })
    const row = (await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending'))[0]!.id
    const p = pressTools(t)
    const [g] = await p.groups()
    expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(main.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
    expect(g!.lines[0]!.left!.tags.find((x) => x.t === 'mark')).toEqual({ t: 'mark', price: 300_000n, kind: null, on: null, shares: null })
    expect((await p.press({ [A_DAY]: { take: [L(row)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => [f.source, f.orderKind, f.shares, f.price])).toEqual([['manual', 'main', 12, 300_000n], ['capture', 'average', 12, 300_000n]])
  })

  test('(c) the owner types the same fill with no order price after the upload: the row pairs same and the press clears it, booking nothing', async () => {
    const t = await bothBuys()
    const row = await t.pending({ shares: 12, price: 300_000n })
    const typed = await t.fill('buy', 12, 300_000n, A_DAY, 'main')
    const p = pressTools(t)
    expect(lines((await p.groups())[0]!)).toEqual([['same', L(row), R(typed)]])
    expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => f.id)).toEqual([typed])
  })

  test('(e) two look-alike rows and one typed fill with no kind: one pairs same, the other is new and hand only marked, and its mark is not explained', async () => {
    const t = await bothBuys()
    await t.pending({ shares: 12, price: 300_000n })
    await t.pending({ shares: 12, price: 300_000n }, false)
    await t.fill('buy', 12, 300_000n, A_DAY)
    const [g] = await pressTools(t).groups()
    expect(g!.lines.map((l) => l.kind).sort()).toEqual(['new', 'same'])
    const left = g!.lines.find((l) => l.kind === 'new')!.left!
    expect(left.handOnly).toBe('marked')
    expect(left.tags.some((x) => x.t === 'mark' && x.explained === true)).toBe(false)
  })

  test('(f) a bare row beside an assumed fill of its look (known order price on the fill only) is new and hand only marked', async () => {
    const t = await bothBuys()
    const row = await t.pending({ shares: 12, price: 300_000n })
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const [g] = await pressTools(t).groups()
    const line = g!.lines.find((l) => l.left?.key === L(row))!
    expect([line.kind, line.right, line.left!.handOnly]).toEqual(['new', null, 'marked'])
  })
})

/** 100 shares booked; 12-07's only order is the MOC reverse sell of 5, and its close of $30.00 fills it. */
async function mocSell(): Promise<ConfirmSetup> {
  return reverseSell(order('sell', 'moc', 'reverse-sell', null, 5))
}
/** The same day on a later reverse day: its only order is the LOC reverse sell of 5 at `limit`. */
async function reverseSell(sent: IbOrder): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, [sent])
  await t.close(A_DAY, 300_000n)
  return t
}
const locSell = (limit: bigint) => reverseSell(order('sell', 'loc', 'reverse-sell', limit, 5))
/** "Edit and book" of the day with one reverse-sell fill. */
const editAndBook = (t: ConfirmSetup, shares: number) =>
  settleByHand(t.run, A_DAY, { fills: [{ side: 'sell', shares, price: '30.00', orderKind: 'reverse-sell' }] }, t.deps)
const sold = (orderPrice?: string): RawFill => ({ side: 'sell', ticker: A_TICKER, shares: 5, price: '30.00', date: A_DAY, ...(orderPrice === undefined ? {} : { orderPrice }) })
const rowOf = async (t: ConfirmSetup) => (await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending'))[0]!.id

describe('a market order matches a market order (rule 4, owner)', () => {
  test('(g) a MOC sell row (order price read as 0) beside its assumed MOC fill pairs same; the press clears it and books nothing', async () => {
    const t = await mocSell()
    expect(await intake(t, [sold('0.0000')])).toMatchObject({ waiting: 1, dropped: 0 })
    const row = await rowOf(t)
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const moc = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    expect([moc.source, moc.orderKind, moc.orderPrice]).toEqual(['assumed', 'reverse-sell', null])
    const p = pressTools(t)
    expect(lines((await p.groups())[0]!)).toEqual([['same', L(row), R(moc.id)]])
    expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => f.id)).toEqual([moc.id])
    expect(await p.waiting()).toEqual([])
  })

  test('(h) a row with no order price beside that assumed MOC fill stays apart and hand only marked', async () => {
    const t = await mocSell()
    await intake(t, [sold()])
    const row = await rowOf(t)
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const moc = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    const [g] = await pressTools(t).groups()
    expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(moc.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
  })

  test('(i) twins with the same known order price, booked one at a time: the marked twin stays new and hand only beside the fill its twin booked, an untouched press clears nothing, a hand tick books it', async () => {
    const t = await bothBuys()
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY, orderPrice: '31.40' } as const
    expect(await intake(t, [read, read])).toMatchObject({ waiting: 2, possibleDuplicates: 1 })
    const rows = await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')
    const plain = rows.find((r) => r.dupPrice === null)!.id
    const marked = rows.find((r) => r.dupPrice !== null)!.id
    const p = pressTools(t)
    expect((await p.press({ [A_DAY]: { take: [L(plain)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    const [g] = await p.groups()
    expect(lines(g!)).toEqual([['new', L(marked), null], ['booked-only', null, R(fill.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
    expect((await p.press({ [A_DAY]: {} })).days[0]).toMatchObject({ booked: 0, cleared: 0 })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, marked))!.status).toBe('pending')
    expect((await p.press({ [A_DAY]: { take: [L(marked)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    expect(t.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.shares, f.price])).toEqual([[12, 300_000n], [12, 300_000n]])
  })

  test('(j) the marked twin booked alone: the other row pairs same with that fill and is cleared (the owner judged the two one fill)', async () => {
    const t = await bothBuys()
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY, orderPrice: '31.40' } as const
    await intake(t, [read, read])
    const rows = await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')
    const plain = rows.find((r) => r.dupPrice === null)!.id
    const marked = rows.find((r) => r.dupPrice !== null)!.id
    const p = pressTools(t)
    expect((await p.press({ [A_DAY]: { take: [L(marked)] } })).days[0]).toMatchObject({ status: 'done', booked: 1 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    expect(lines((await p.groups())[0]!)).toEqual([['same', L(plain), R(fill.id)]])
  })

  test('(k) a marked twin whose mark a typed fill explains is still hand only marked beside the fill its twin booked: an untouched press books and clears nothing', async () => {
    const t = await bothBuys()
    const typed = await t.fill('buy', 12, 290_000n, A_DAY)
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY, orderPrice: '31.40' } as const
    expect(await intake(t, [read, read])).toMatchObject({ waiting: 2, possibleDuplicates: 2 })
    const [first, second] = (await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).map((r) => r.id)
    const p = pressTools(t)
    expect((await p.press({ [A_DAY]: { take: [L(first!)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    const [g] = await p.groups()
    expect(lines(g!)).toContainEqual(['differs', L(second!), R(typed)])
    expect(lines(g!)).toContainEqual(['booked-only', null, R(fill.id)])
    const left = g!.lines.find((l) => l.left?.key === L(second!))!.left!
    expect(left.tags.some((x) => x.t === 'mark' && x.explained === true)).toBe(true)
    expect(left.handOnly).toBe('marked')
    expect((await p.press({ [A_DAY]: {} })).days[0]).toMatchObject({ booked: 0, cleared: 0 })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, second!))!.status).toBe('pending')
    expect(t.f.ib.fills.filter((f) => f.source === 'capture')).toHaveLength(1)
    expect(t.f.ib.fills.some((f) => f.id === typed)).toBe(true)
  })

  test('a typed reverse-sell fill pairs same with a MOC row and with a LOC reverse-sell row alike', async () => {
    for (const read of ['0.0000', '30.10']) {
      const t = await mocSell()
      await intake(t, [sold(read)])
      const row = await rowOf(t)
      const typed = await t.fill('sell', 5, 300_000n, A_DAY, 'reverse-sell')
      expect(lines((await pressTools(t).groups())[0]!)).toEqual([['same', L(row), R(typed)]])
    }
  })

  test('an "Edit and book" reverse-sell fill on a LOC reverse day is no market order: beside a LOC row with its price read and other shares it pairs differs', async () => {
    const t = await locSell(301_000n)
    await intake(t, [sold('30.10')])
    const row = await rowOf(t)
    await editAndBook(t, 7)
    const hand = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    expect([hand.source, hand.orderKind, hand.orderPrice]).toEqual(['manual', 'reverse-sell', null])
    expect(lines((await pressTools(t).groups())[0]!)).toEqual([['differs', L(row), R(hand.id)]])
  })

  test('a day with only its limit part fixed no market order: the MOC row is offered as new and hand only marked, beside the market fill booked for the day', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await insertLimitOnly(t.f.repos, { runId: t.runId, tradeDate: A_DAY, limit: [order('sell', 'limit', 'take-profit', 362_000n, 75)] })
    await t.close(A_DAY, 300_000n)
    await intake(t, [sold('0.0000')])
    const row = await rowOf(t)
    await editAndBook(t, 5)
    const hand = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    const [g] = await pressTools(t).groups()
    expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(hand.id)]])
    expect(g!.lines[0]!.left).toMatchObject({ handOnly: 'marked', tags: expect.arrayContaining([expect.objectContaining({ t: 'ib-label', label: 'not-expected' })]) })
  })

  test('a cancelled day has no market order: the MOC row is offered as new and hand only marked with no orders, beside the market fill booked for the day', async () => {
    for (const by of [{ cause: 'pause' as const }, { cause: 'split' as const, splitOn: A_DAY }]) {
      const t = await mocSell()
      await intake(t, [sold('0.0000')])
      const row = await rowOf(t)
      await editAndBook(t, 5)
      const hand = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
      expect(lines((await pressTools(t).groups())[0]!)).toEqual([['same', L(row), R(hand.id)]])
      // No path of the app cancels a day it has already booked by hand: the mark is put here so that the same fill stands beside it.
      await t.f.repos.ibDayCancelRepo.put(t.runId, A_DAY, by)
      const [g] = await pressTools(t).groups()
      expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(hand.id)]])
      expect(g!.lines[0]!.left).toMatchObject({ handOnly: 'marked', tags: expect.arrayContaining([expect.objectContaining({ t: 'ib-label', label: 'no-orders' })]) })
    }
  })

  test('an "Edit and book" reverse-sell fill on a MOC day is a market order: beside a MOC row it pairs same and the press clears the row', async () => {
    const t = await mocSell()
    await intake(t, [sold('0.0000')])
    const row = await rowOf(t)
    await editAndBook(t, 5)
    const hand = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    const p = pressTools(t)
    expect(lines((await p.groups())[0]!)).toEqual([['same', L(row), R(hand.id)]])
    expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => f.id)).toEqual([hand.id])
  })

  test('a MOC row beside an assumed LOC reverse-sell fill of its look is new and hand only marked; a press books nothing', async () => {
    const t = await locSell(299_000n)
    await intake(t, [sold('0.0000')])
    const row = await rowOf(t)
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const loc = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    expect([loc.source, loc.orderKind, loc.orderPrice, loc.shares, loc.price]).toEqual(['assumed', 'reverse-sell', 299_000n, 5, 300_000n])
    const p = pressTools(t)
    const [g] = await p.groups()
    expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(loc.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
    await p.press({})
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => f.id)).toEqual([loc.id])
    expect((await p.waiting()).map((r) => r.id)).toEqual([row])
  })

  test('a row with no read (an intake with no vision call) is never a market order, whatever its order price said', async () => {
    const t = await mocSell()
    await ingestIbCapture(t.run, img(2), [sold('0.0000')], { repos: { ...t.f.repos, captureRepo: fakeRepos().repos.captureRepo }, today: WED })
    expect(t.f.records.reads).toEqual([])
    const row = await rowOf(t)
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const moc = t.f.ib.fills.find((f) => f.filledOn === A_DAY)!
    const [g] = await pressTools(t).groups()
    expect(lines(g!)).toEqual([['new', L(row), null], ['booked-only', null, R(moc.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
  })
})

describe('two identical MOC rows booked in two presses (rule 4)', () => {
  // With an order of 5 the second row reads already booked against the order its twin's fill answers: it must still not pair with that fill.
  for (const ordered of [10, 5]) {
    test(`a MOC order of ${ordered} and two 5-share MOC rows read at 0: the first press books one, the second books the other and clears nothing`, async () => {
      const t = await reverseSell(order('sell', 'moc', 'reverse-sell', null, ordered))
      expect(await intake(t, [sold('0.0000'), sold('0.0000')])).toMatchObject({ waiting: 2, dropped: 0 })
      const [first, second] = (await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).map((r) => r.id)
      const p = pressTools(t)
      expect((await p.press({ [A_DAY]: { take: [L(first!)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
      const booked = t.f.ib.fills.find((f) => f.source === 'capture')!
      const [g] = await p.groups()
      expect(lines(g!)).toContainEqual(['new', L(second!), null])
      expect(lines(g!)).not.toContainEqual(['same', L(second!), R(booked.id)])
      expect((await p.press({ [A_DAY]: { take: [L(second!)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
      expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY).map((f) => [f.source, f.shares])).toEqual([['capture', 5], ['capture', 5]])
      expect(await p.waiting()).toEqual([])
    })
  }
})
