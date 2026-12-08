import { describe, expect, test } from 'bun:test'
import { editIbFill } from '../src/domain/ib/booking'
import { loadIbDetail } from '../src/domain/ib/runs'
import { settleAsAssumed, settleByHand } from '../src/domain/ib/settle'
import { lastSettleView, undoIbSettle } from '../src/domain/ib/settle-undo'
import { A_DAY, A_NEXT, A_START } from './ib-assumed-fixture'
import { fillBody } from './ib-assumed-http-fixture'
import { undoSetup } from './ib-settle-undo-fixture'

const BOTH = [[A_DAY, null], [A_NEXT, null]]

describe('undoIbSettle', () => {
  test('"Filled as assumed" undone: its fills and marks are gone, the days are assumed again, the record is gone, no figure moved', async () => {
    const u = await undoSetup()
    const booksBefore = await u.s.books()
    const done = await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    expect(await u.assumedDays()).toEqual([])
    const row = await u.record()
    expect(row).toMatchObject({ how: 'assumed', endedCycle: false, fillIds: done.fillIds })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY, A_NEXT], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.source)).toEqual(['manual'])
    expect(u.s.f.ib.settled).toEqual([])
    expect(u.s.f.ib.settles).toEqual([])
    expect(await u.assumedDays()).toEqual(BOTH)
    expect(await u.s.books()).toEqual(booksBefore)
  })

  test('"Edit and book" undone the same way: the typed fill is gone and the day is assumed again', async () => {
    const u = await undoSetup()
    const ids = await settleByHand(await u.run(), A_DAY, { fills: [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }] }, u.deps)
    expect(await u.assumedDays()).toEqual([[A_NEXT, null]])
    const row = await u.record()
    expect(row).toMatchObject({ how: 'manual', fillIds: ids })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.source)).toEqual(['manual'])
    expect(u.s.f.ib.settled).toEqual([])
    expect(await u.assumedDays()).toEqual(BOTH)
  })

  test('a settle\'s fill edited before the undo: the undo removes it as it stands, and the count is the count now', async () => {
    const u = await undoSetup()
    const lines = [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }, { side: 'buy', shares: 3, price: '30.5', orderKind: 'average' }]
    const [first, second] = await settleByHand(await u.run(), A_DAY, { fills: lines }, u.deps)
    await editIbFill(await u.run(), first!, fillBody('buy', 4, '31', A_DAY, 'main'), u.deps)
    expect(u.s.f.ib.fills.find((f) => f.id === first)).toMatchObject({ shares: 4, source: 'manual' })
    const row = await u.record()
    expect(row).toMatchObject({ fillCount: 2, fillIds: [first, second] })
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 2 })
    expect(u.s.f.ib.fills.map((f) => f.shares)).toEqual([100])
  })

  test('a fill of the settle deleted before the undo is not counted; the Undo still goes ahead', async () => {
    const u = await undoSetup()
    const lines = [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }, { side: 'buy', shares: 3, price: '30.5', orderKind: 'average' }]
    const [, second] = await settleByHand(await u.run(), A_DAY, { fills: lines }, u.deps)
    expect((await u.s.deleteFill(second!)).status).toBe(204)
    const row = await u.record()
    expect(row.fillCount).toBe(1)
    expect(await undoIbSettle(await u.run(), row.id, u.deps)).toEqual({ days: [A_DAY], fills: 1 })
    expect(u.s.f.ib.fills.map((f) => f.shares)).toEqual([100])
  })

  test('a close record is never undoable, and nothing is deleted', async () => {
    const u = await undoSetup()
    const cycleId = u.s.f.ib.cycles[0]!.id
    const { settleId } = await u.s.f.repos.ibSettledDayRepo.settle(u.s.runId, { cycleId, how: 'close', endedCycle: true }, [{ tradeDate: A_DAY, how: 'assumed' }], [])
    const before = u.s.stored()
    await expect(undoIbSettle(await u.run(), settleId!, u.deps)).rejects.toMatchObject({ kind: 'ib-cycle-closed' })
    expect(u.s.stored()).toEqual(before)
    const parts = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(parts, await u.record(), parts.assumeBefore)).toMatchObject({ how: 'close', undoable: false, blockedBy: 'ended-cycle' })
  })

  test('the books check judges the entries without the settle: an older sale that came to rest on its fills refuses the Undo with the check\'s own code', async () => {
    const u = await undoSetup()
    const sale = (await u.s.addFill(fillBody('sell', 10, '33', A_NEXT))).body.id
    await settleByHand(await u.run(), A_DAY, { fills: [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }] }, u.deps)
    expect((await u.s.editFill(sale, fillBody('sell', 140, '33', A_NEXT))).status).toBe(204)
    const before = u.s.stored()
    const refused = await u.undo((await u.record()).id)
    expect(refused.status).toBe(422)
    expect(refused.body.error).toMatch(/^ib-/)
    expect(refused.body.error).not.toBe('ib-settle-first')
    expect(u.s.stored()).toEqual(before)
  })
})

describe('lastSettle on the run detail', () => {
  test('null without a record; undoable with blockedBy null; later-entry after a typed fill; the days, the count and the instant', async () => {
    const u = await undoSetup()
    expect((await loadIbDetail(await u.run(), u.deps)).lastSettle).toBeNull()
    await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    const row = await u.record()
    const view = (await loadIbDetail(await u.run(), u.deps)).lastSettle
    expect(view).toEqual({ id: row.id, how: 'assumed', days: [A_DAY, A_NEXT], fills: 1, at: new Date(row.at).toISOString(), undoable: true, blockedBy: null })
    expect(view!.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect((await u.s.addFill({ side: 'buy', shares: 1, price: '31', fee: '0', filledOn: '2026-12-09' })).status).toBe(201)
    expect((await loadIbDetail(await u.run(), u.deps)).lastSettle).toMatchObject({ id: row.id, undoable: false, blockedBy: 'later-entry' })
  })

  test('a correction written after the settle blocks it too; the days of an older record are not its own', async () => {
    const u = await undoSetup()
    await settleAsAssumed(await u.run(), A_DAY, u.deps)
    await settleAsAssumed(await u.run(), A_NEXT, u.deps)
    const newest = await u.record()
    const before = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(before, newest, before.assumeBefore)).toMatchObject({ days: [A_NEXT], fills: 0, undoable: true })
    await u.s.f.repos.ibCorrectionRepo.insert({
      runId: u.s.runId, kind: 'cash', effectiveOn: A_START, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null,
    })
    const after = await u.s.partsAt('2026-12-09')
    expect(lastSettleView(after, newest, after.assumeBefore)).toMatchObject({ undoable: false, blockedBy: 'later-entry' })
  })
})
