import { describe, expect, test } from 'bun:test'
import { loadIbDetail } from '../src/domain/ib/runs'
import { settleByHand } from '../src/domain/ib/settle'
import { lastSettleView, undoRefusal } from '../src/domain/ib/settle-undo'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { fillBody } from './ib-assumed-http-fixture'
import { undoSetup } from './ib-settle-undo-fixture'

const BOOKS_CODES = ['ib-negative-shares', 'ib-negative-cash', 'ib-fill-after-cycle-end']

/** A sale of `sold` typed (dated `filledOn`), "Edit and book" with a buy of 50, then the sale edited to `edited`: it rests on the 50 shares. */
async function saleResting(filledOn: string, edited: number | null, orderKind?: 'take-profit') {
  const u = await undoSetup()
  expect((await u.s.settle(A_DAY)).status).toBe(200)
  const id = (await u.s.addFill(fillBody('sell', 10, '33', filledOn, orderKind))).body.id as number
  expect((await u.s.settleByHand(A_NEXT, [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }])).status).toBe(201)
  if (edited !== null) expect((await u.s.editFill(id, fillBody('sell', edited, '33', filledOn, orderKind))).status).toBe(204)
  return { u, record: await u.record() }
}

const blockedBy = async (u: Awaited<ReturnType<typeof undoSetup>>) => (await u.s.detail()).lastSettle?.blockedBy

describe('the run detail predicts the Undo\'s two refusals', () => {
  test('a changed older fill rests on the settle\'s fills and the cycle would end: blockedBy ends-cycle, exactly when the press answers ib-undo-ends-cycle', async () => {
    const { u, record } = await saleResting('2026-12-09', 112)
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: false, blockedBy: 'ends-cycle' })
    expect(await u.undo(record.id)).toEqual({ status: 422, body: { error: 'ib-undo-ends-cycle' } })
  })

  test('the same with the sale dated before the order day', async () => {
    const { u, record } = await saleResting(A_NEXT, 112, 'take-profit')
    expect(await blockedBy(u)).toBe('ends-cycle')
    expect(await u.undo(record.id)).toEqual({ status: 422, body: { error: 'ib-undo-ends-cycle' } })
  })

  test('an older sale that rests on the settle\'s fills so that shares would go below 0: blockedBy books, exactly when the press answers a books code', async () => {
    const u = await undoSetup()
    const sale = (await u.s.addFill(fillBody('sell', 10, '33', A_NEXT))).body.id
    await settleByHand(await u.run(), A_DAY, { fills: [{ side: 'buy', shares: 50, price: '31', orderKind: 'main' }] }, u.deps)
    expect((await u.s.editFill(sale, fillBody('sell', 140, '33', A_NEXT))).status).toBe(204)
    const record = await u.record()
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: false, blockedBy: 'books' })
    const answer = await u.undo(record.id)
    expect(answer.status).toBe(422)
    expect(BOOKS_CODES).toContain(answer.body.error)
  })

  test('nothing refuses: blockedBy null, undoable, and the press undoes it', async () => {
    const { u, record } = await saleResting('2026-12-09', null)
    expect((await u.s.detail()).lastSettle).toMatchObject({ id: record.id, undoable: true, blockedBy: null })
    expect((await u.undo(record.id)).status).toBe(200)
  })

  test('once the sale is edited back, blockedBy is null again and the Undo goes through', async () => {
    const { u, record } = await saleResting('2026-12-09', 112)
    expect(await blockedBy(u)).toBe('ends-cycle')
    const id = u.s.f.ib.fills.find((f) => f.side === 'sell')!.id
    expect((await u.s.editFill(id, fillBody('sell', 10, '33', '2026-12-09'))).status).toBe(204)
    expect(await blockedBy(u)).toBeNull()
    expect((await u.undo(record.id)).status).toBe(200)
  })

  test('a later entry still comes first', async () => {
    const { u } = await saleResting('2026-12-09', 112)
    expect((await u.s.addFill(fillBody('buy', 1, '31', '2026-12-09'))).status).toBe(201)
    expect(await blockedBy(u)).toBe('later-entry')
  })

  test('undoRefusal is the part of the Undo after the record checks: the same answer from the domain function and the view', async () => {
    const { u, record } = await saleResting('2026-12-09', 112)
    const parts = await u.s.partsAt('2026-12-09')
    const cycle = parts.cycles.at(-1)!
    expect(undoRefusal(parts, record, cycle, parts.assumeBefore)).toEqual({ code: 'ib-undo-ends-cycle', why: 'ends-cycle' })
    expect(lastSettleView(parts, record, parts.assumeBefore)).toMatchObject({ undoable: false, blockedBy: 'ends-cycle' })
    expect((await loadIbDetail(await u.run(), u.deps)).lastSettle).toMatchObject({ blockedBy: 'ends-cycle' })
  })
})
