import { describe, expect, test } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { ingestIbCapture } from '../src/domain/ib/capture'
import { settleAsAssumed, settleByHand } from '../src/domain/ib/settle'
import type { ViewGroup } from '../src/domain/pending-view'
import { fakeRepos } from './booking-fakes'
import { A_DAY, A_TICKER } from './ib-assumed-fixture'
import { L, pressTools, R } from './ib-confirm-checked-fixture'
import { bothBuys, pair, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const lines = (g: ViewGroup) => g.lines.map(pair)
const img = (n: number) => ({ base64: Buffer.from(`ib-twins-${n}`).toString('base64'), mime: 'image/png' })
/** The intake of one screenshot, as `ib-capture.test.ts` drives it. */
const intake = (t: ConfirmSetup, fills: RawFill[]) =>
  ingestIbCapture(t.run, img(1), fills, { repos: { ...t.f.repos, captureRepo: fakeRepos().repos.captureRepo }, today: WED })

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

  test('(d) equal known order prices still pair same: "Filled as assumed" books the row\'s own order and the press clears the row', async () => {
    const t = await bothBuys()
    const row = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    await settleAsAssumed(t.run, A_DAY, t.deps)
    const mainFill = t.f.ib.fills.find((f) => f.source === 'assumed' && f.orderPrice === 314_000n)!
    const p = pressTools(t)
    expect(lines((await p.groups())[0]!)).toContainEqual(['same', L(row), R(mainFill.id)])
    expect((await p.press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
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
