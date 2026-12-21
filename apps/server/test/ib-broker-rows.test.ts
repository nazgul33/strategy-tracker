import { describe, expect, test } from 'bun:test'
import { rejectIbPending } from '../src/domain/ib/pending'
import type { NewIbPending } from '../src/domain/ib/repo-types'
import { brokerEvidenceOf, type BrokerEvidence } from '../src/domain/pending-evidence'
import type { ViewLine } from '../src/domain/pending-view'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { L, pressTools, R } from './ib-confirm-checked-fixture'
import { confirmSetup, threeDays, type ConfirmSetup } from './ib-pending-confirm-fixture'

type Evidence = { brokerFillId: number; side: 'buy' | 'sell'; type: 'limit' | 'market' | 'loc' | 'moc' | 'loo' | 'moo'; price: bigint | null; shares: number }

const known = new WeakMap<object, BrokerEvidence[]>()
/** The fake lookup of a fixture's repos, injected once and answering every evidence added since. */
function inject(t: ConfirmSetup, ev: BrokerEvidence): void {
  const list = known.get(t.f.repos) ?? []
  if (list.length === 0) Object.assign(t.f.repos, { brokerEvidenceRepo: fakeBrokerEvidenceRepo(list) })
  list.push(ev)
  known.set(t.f.repos, list)
}

/** A waiting broker row and the evidence the fake lookup answers for it; `over` changes the row, `ev` the evidence (its day follows the row's). */
async function brokerRow(t: ConfirmSetup, ev: Evidence, over: Partial<NewIbPending> = {}): Promise<number> {
  const filledOn = over.filledOn ?? A_DAY
  const row: NewIbPending = {
    runId: t.runId, captureId: null, brokerFillId: ev.brokerFillId, side: ev.side, shares: ev.shares, price: 310_200n, fee: 7, filledOn, dateRead: true, dupPrice: null,
    orderPrice: ev.type === 'moc' || ev.type === 'market' || ev.type === 'moo' ? null : ev.price, ...over,
  }
  const [id] = await t.f.repos.ibPendingRepo.insertMany([row])
  inject(t, brokerEvidenceOf({ ...ev, filledOn, orderTime: null }))
  return id!
}

const BUY_12: Evidence = { brokerFillId: 9201, side: 'buy', type: 'loc', price: 314_000n, shares: 12 }
const linesOfDay = async (t: ConfirmSetup, day: string): Promise<ViewLine[]> => (await pressTools(t).groups()).find((g) => g.key === day)!.lines
const lineOf = async (t: ConfirmSetup, day: string, key: string): Promise<ViewLine> => (await linesOfDay(t, day)).find((l) => l.left?.key === key)!

describe('IB reviews and books broker rows', () => {
  test('a broker row is shown on the left with source broker and no shot', async () => {
    const t = await threeDays()
    const id = await brokerRow(t, BUY_12)
    const line = await lineOf(t, A_DAY, L(id))
    expect(line.left).toMatchObject({ source: 'broker', shot: null, captureId: null, hasImage: false, imageKept: false, edited: false, handOnly: null })
    const group = (await pressTools(t).groups()).find((g) => g.key === A_DAY)!
    expect(group.shots).toEqual([])
  })

  test('a broker row gets no mark, writes no decision and keeps the label its sent orders give', async () => {
    const t = await threeDays()
    const id = await brokerRow(t, BUY_12)
    const tags = (await lineOf(t, A_DAY, L(id))).left!.tags
    expect(tags.some((x) => x.t === 'mark')).toBe(false)
    expect(tags).toContainEqual(expect.objectContaining({ t: 'ib-label', label: 'as-expected' }))

    // The control: a booked fill the same as the row marks a screenshot row, and a broker row gets none.
    const u = await threeDays()
    await u.fill('buy', 12, 310_200n, A_DAY, null, 7)
    const shot = await u.pending({ shares: 12, price: 310_200n, fee: 7, orderPrice: 314_000n })
    const broker = await brokerRow(u, BUY_12)
    const marked = (await linesOfDay(u, A_DAY)).flatMap((l) => (l.left === null ? [] : [l.left]))
    expect(marked.find((s) => s.key === L(shot))!.tags.some((x) => x.t === 'mark')).toBe(true)
    expect(marked.find((s) => s.key === L(broker))!.tags.some((x) => x.t === 'mark')).toBe(false)

    const sell = await brokerRow(t, { brokerFillId: 9203, side: 'sell', type: 'loc', price: 331_000n, shares: 25 }, { price: 331_000n })
    const p = pressTools(t)
    const run = (await t.f.repos.ibRunRepo.get(t.runId))!
    await rejectIbPending(run, sell, t.deps)
    expect(await p.status(sell)).toBe('rejected')
    await p.press({ [A_DAY]: { take: [L(id)] } })
    expect(await p.status(id)).toBe('confirmed')
    expect(t.f.records.decisions).toEqual([])
  })

  test('a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs', async () => {
    for (const [fee, kind] of [[7, 'same'], [8, 'differs']] as const) {
      const t = await threeDays()
      const typed = await t.fill('buy', 3, 300_000n, A_NEXT, null, fee)
      const id = await brokerRow(t, { brokerFillId: 9210, side: 'buy', type: 'loc', price: 305_500n, shares: 3 }, { filledOn: A_NEXT, price: 300_000n })
      const line = await lineOf(t, A_NEXT, L(id))
      expect([line.kind, line.right?.key]).toEqual([kind, R(typed)])
      expect(t.f.ib.fills.find((f) => f.id === typed)).toMatchObject({ source: 'manual', orderPrice: null })
    }
  })

  test('the press books a ticked broker row with source broker, its brokerFillId and the row\'s order price', async () => {
    const t = await threeDays()
    const id = await brokerRow(t, BUY_12)
    const p = pressTools(t)
    const res = await p.press({ [A_DAY]: { take: [L(id)] } })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    const booked = t.f.ib.fills.filter((f) => f.brokerFillId !== undefined)
    expect(booked).toHaveLength(1)
    expect(booked[0]).toMatchObject({ source: 'broker', brokerFillId: 9201, orderPrice: 314_000n, side: 'buy', shares: 12, price: 310_200n, fee: 7 })
    expect(t.f.ib.fills.some((f) => f.source === 'capture')).toBe(false)
  })

  test('a broker row pairs with the assumed fill of its order and the press replaces it', async () => {
    const t = await threeDays()
    const assumed = await t.f.repos.ibFillRepo.insert({
      runId: t.runId, side: 'buy', shares: 12, price: 310_000n, fee: 26, filledOn: A_DAY, source: 'assumed', orderKind: 'main', orderPrice: 314_000n,
    })
    const id = await brokerRow(t, BUY_12)
    const line = await lineOf(t, A_DAY, L(id))
    expect(line.kind).toBe('update')
    expect(line.right).toMatchObject({ key: R(assumed), source: 'assumed', orderPrice: 314_000n })
    const res = await pressTools(t).press({ [A_DAY]: { take: [L(id)], delete: [R(assumed)] } })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1, deleted: 1 })
    expect(t.f.ib.fills.some((f) => f.source === 'assumed')).toBe(false)
    expect(t.f.ib.fills.find((f) => f.brokerFillId === 9201)).toMatchObject({ source: 'broker', orderPrice: 314_000n })
  })

  test('a broker MOC row is keyed market and pairs with the MOC assumed fill', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'moc', 'reverse-sell', null, 25)])
    await t.close(A_DAY, 310_200n)
    const assumed = await t.f.repos.ibFillRepo.insert({
      runId: t.runId, side: 'sell', shares: 25, price: 310_200n, fee: 7, filledOn: A_DAY, source: 'assumed', orderKind: 'reverse-sell', orderPrice: null,
    })
    const id = await brokerRow(t, { brokerFillId: 9220, side: 'sell', type: 'moc', price: null, shares: 25 })
    const line = await lineOf(t, A_DAY, L(id))
    expect([line.kind, line.right?.key]).toEqual(['same', R(assumed)])
  })

  test('a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker', async () => {
    const t = await threeDays()
    const first = await brokerRow(t, BUY_12)
    const p = pressTools(t)
    await p.press({ [A_DAY]: { take: [L(first)] } })
    const second = await brokerRow(t, { ...BUY_12, brokerFillId: 9202 })
    const lines = await linesOfDay(t, A_DAY)
    const line = lines.find((l) => l.left?.key === L(second))!
    expect(line.kind).toBe('new')
    expect(line.right).toBeNull()
    const booked = lines.find((l) => l.right?.source === 'broker')!
    expect(booked.kind).toBe('booked-only')
    expect(booked.right!.handOnly).toBe('from-broker')
  })
})
