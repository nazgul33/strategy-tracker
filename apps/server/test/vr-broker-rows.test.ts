import { describe, expect, test } from 'bun:test'
import type { BrokerEvidence } from '../src/domain/pending-evidence'
import { editVrPending, rejectVrPending } from '../src/domain/vr/pending'
import { DAY, pressSetup, type PressSetup } from './vr-confirm-checked-fixture'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

const G = `${DAY}:buy`
const L = (id: number) => `L${id}`
const R = (id: number) => `R${id}`
const ORDER = { orderPrice: 451_600n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }

const evidence = (brokerFillId: number): BrokerEvidence => ({
  brokerFillId, side: 'buy', filledOn: DAY, orderType: '매수/LOC', orderPrice: 451_600n, orderPriceRead: true, orderedShares: 3, orderTime: '09:31:05',
})

/** A fixture whose repos find the broker evidence of the fill ids 9101 and 9102. */
async function brokerSetup(): Promise<PressSetup & { brokerRow(over?: Record<string, unknown>): Promise<number> }> {
  const s = await pressSetup()
  Object.assign(s.repos, { brokerEvidenceRepo: fakeBrokerEvidenceRepo([evidence(9101), evidence(9102)]) })
  const brokerRow = async (over: Record<string, unknown> = {}): Promise<number> => {
    const [id] = await s.repos.vrPendingRepo.insertMany([{
      runId: s.runId, captureId: null, brokerFillId: 9101, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: DAY, dateRead: true, dupPrice: null, ...ORDER, ...over,
    }])
    return id!
  }
  return { ...s, brokerRow }
}

const leftOf = async (s: PressSetup, id: number) => (await s.groups()).flatMap((g) => g.lines).find((l) => l.left?.key === L(id))!

describe('VR broker rows', () => {
  test('a broker row is shown on the left with source broker, no shot and no image', async () => {
    const s = await brokerSetup()
    const id = await s.brokerRow()
    const line = await leftOf(s, id)
    expect(line.kind).toBe('new')
    expect(line.left).toMatchObject({ source: 'broker', shot: null, captureId: null, hasImage: false, imageKept: false, edited: false, handOnly: null, orderType: '매수/LOC', orderPrice: 451_600n })
    expect(line.left!.tags).toEqual([])
    expect((await s.groups())[0]!.shots).toEqual([])
  })

  test('a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs', async () => {
    const s = await brokerSetup()
    const id = await s.brokerRow()
    const equal = await s.book('buy', 3, 451_500n, DAY, { fee: 7 })
    const line = await leftOf(s, id)
    expect(line.kind).toBe('same')
    expect(line.right!.key).toBe(R(equal))
    expect(line.right).toMatchObject({ source: 'typed' })
    await s.repos.vrFillRepo.update(s.runId, equal, { side: 'buy', shares: 3, price: 451_500n, fee: 8, filledOn: DAY })
    expect((await leftOf(s, id)).kind).toBe('differs')
  })

  test("the press books a ticked broker row with source broker, its brokerFillId and the row's order columns", async () => {
    const s = await brokerSetup()
    const id = await s.brokerRow()
    await s.brokerRow({ brokerFillId: 9102, shares: 2, price: 440_000n })
    const res = await s.press({ [G]: { take: [L(id)] } })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1, refused: [] })
    const fills = await s.fills()
    expect(fills).toHaveLength(1)
    expect(fills[0]).toMatchObject({ source: 'broker', brokerFillId: 9101, shares: 3, price: 451_500n, fee: 7, orderType: '매수/LOC', orderPrice: 451_600n, orderedShares: 3, orderTime: '09:31:05' })
    expect(await s.waiting()).toHaveLength(1)
    const line = (await s.groups())[0]!.lines.find((l) => l.right !== null)!
    expect(line).toMatchObject({ kind: 'booked-only', right: { key: R(fills[0]!.id), source: 'broker', handOnly: 'from-broker' } })
  })

  test('a broker row gets no mark and no stamp', async () => {
    const control = await brokerSetup()
    await control.book('buy', 3, 451_500n, DAY, { fee: 8 })
    const shot = await control.row({ price: 451_500n, fee: 7 })
    expect((await leftOf(control, shot)).left!.tags.some((t) => t.t === 'mark')).toBe(true)

    const s = await brokerSetup()
    await s.book('buy', 3, 451_500n, DAY, { fee: 8 })
    const id = await s.brokerRow()
    expect((await leftOf(s, id)).left!.tags.some((t) => t.t === 'mark')).toBe(false)

    const t = await brokerSetup()
    const typed = await t.book('buy', 3, 451_500n, DAY, { fee: 7 })
    const rowId = await t.brokerRow()
    const other = await t.brokerRow({ brokerFillId: 9102, shares: 2, price: 440_000n })
    const res = await t.press({ [G]: {} })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
    expect((await t.waiting()).map((r) => r.id)).toEqual([other])
    const fill = (await t.fills()).find((f) => f.id === typed)!
    expect(fill).toMatchObject({ source: 'manual', orderType: null, orderPrice: null, orderedShares: null, orderTime: null })
    expect(fill.brokerFillId ?? null).toBeNull()
    const line = (await t.groups())[0]!.lines.find((l) => l.right !== null)!
    expect(line.right).toMatchObject({ key: R(typed), source: 'typed', handOnly: null })
    expect(rowId).toBeGreaterThan(0)
  })

  test('a broker row booked, cleared or rejected writes no vision decision', async () => {
    const s = await brokerSetup()
    const booked = await s.brokerRow({ brokerFillId: 9101 })
    await s.press({ [G]: { take: [L(booked)] } })
    expect(s.h.records.decisions).toEqual([])

    const c = await brokerSetup()
    await c.book('buy', 3, 451_500n, DAY, { fee: 7 })
    await c.brokerRow()
    await c.press({ [G]: {} })
    expect(c.h.records.decisions).toEqual([])

    const r = await brokerSetup()
    const id = await r.brokerRow()
    await rejectVrPending(r.run, id, r.deps)
    expect(await r.waiting()).toEqual([])
    expect((await r.repos.vrPendingRepo.listForRun(r.runId, 'rejected')).map((x) => x.id)).toEqual([id])
    expect(r.h.records.decisions).toEqual([])
  })

  test('a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker', async () => {
    const s = await brokerSetup()
    const first = await s.brokerRow({ brokerFillId: 9101 })
    await s.press({ [G]: { take: [L(first)] } })
    const [booked] = await s.fills()
    const second = await s.brokerRow({ brokerFillId: 9102 })
    const lines = (await s.groups())[0]!.lines
    const mine = lines.find((l) => l.left?.key === L(second))!
    expect(mine.kind).toBe('new')
    expect(mine.right).toBeNull()
    const theirs = lines.find((l) => l.right?.key === R(booked!.id))!
    expect(theirs.kind).toBe('booked-only')
    expect(theirs.right).toMatchObject({ source: 'broker', handOnly: 'from-broker' })
  })

  test('a broker row ticked with the typed fill of its differs line replaces it with a broker fill', async () => {
    const s = await brokerSetup()
    const typed = await s.book('buy', 3, 451_000n, DAY, { fee: 7 })
    const id = await s.brokerRow()
    const line = await leftOf(s, id)
    expect(line.kind).toBe('differs')
    expect(line.right!.key).toBe(R(typed))
    const res = await s.press({ [G]: { take: [L(id)], delete: [R(typed)] } })
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1, deleted: 1 })
    const fills = await s.fills()
    expect(fills).toHaveLength(1)
    expect(fills[0]).toMatchObject({ source: 'broker', brokerFillId: 9101, price: 451_500n })
    expect(fills.some((f) => f.id === typed)).toBe(false)
  })

  test('an edit of a broker row runs no re-mark and leaves its mark columns null', async () => {
    const s = await brokerSetup()
    const id = await s.brokerRow()
    const sibling = await s.row({ price: 450_000n, dupPrice: 449_000n, dupKind: 'booked', dupOn: DAY, dupShares: 3, dupOrderPrice: null })
    const listed: string[] = []
    const fillRepo = s.repos.vrFillRepo, pendingRepo = s.repos.vrPendingRepo
    const [fills, pending] = [fillRepo.listForRun, pendingRepo.listForRun]
    fillRepo.listForRun = (...a: Parameters<typeof fills>) => { listed.push('fills'); return fills.apply(fillRepo, a) }
    pendingRepo.listForRun = (...a: Parameters<typeof pending>) => { listed.push('pending'); return pending.apply(pendingRepo, a) }
    await editVrPending(s.run, id, { side: 'buy', shares: 4, price: '45.10', fee: '0.07', filledOn: DAY }, s.deps)
    fillRepo.listForRun = fills
    pendingRepo.listForRun = pending
    expect(listed).toEqual([])
    const row = (await s.waiting()).find((r) => r.id === id)!
    expect(row).toMatchObject({ shares: 4, price: 451_000n, dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null, brokerFillId: 9101, captureId: null })
    expect((await s.waiting()).find((r) => r.id === sibling)).toMatchObject({ dupPrice: 449_000n, dupKind: 'booked' })
    const view = (await leftOf(s, id)).left!
    expect(view).toMatchObject({ source: 'broker', edited: false, shares: 4 })
  })
})
