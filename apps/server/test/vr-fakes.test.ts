import { describe, test, expect } from 'bun:test'
import type { NewVrFill, NewVrPending } from '../src/domain/vr/repo-types'
import { makeVrFakes } from './vr-fakes'
import { NO_RECORD } from './decision-fakes'

const pendingRow = (runId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
  ({ runId, captureId: 1, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
const fillFor = (runId: number, over: Partial<NewVrFill> = {}): NewVrFill =>
  ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', ...over })

describe('fake ids are never handed out again, as the database\'s auto-increment', () => {
  test('a deleted fill\'s or cash movement\'s id, and the last fill id after a delete of it, are not reused', async () => {
    const f = makeVrFakes()
    const first = await f.repos.vrFillRepo.insert(fillFor(7))
    await f.repos.vrFillRepo.deleteById(7, first)
    expect(await f.repos.vrFillRepo.insert(fillFor(7))).toBe(first + 1)
    const move = await f.repos.vrCashRepo.insert({ runId: 7, kind: 'deposit', amountCents: 100, movedOn: '2026-11-03', note: null, cycleId: null })
    await f.repos.vrCashRepo.deleteById(7, move)
    expect(await f.repos.vrCashRepo.insert({ runId: 7, kind: 'deposit', amountCents: 100, movedOn: '2026-11-03', note: null, cycleId: null })).toBe(move + 1)
    const [row] = await f.repos.vrPendingRepo.insertMany([pendingRow(7)])
    const last = Math.max(...f.fills.map((x) => x.id))
    await f.repos.vrPendingRepo.writeDay({ runId: 7, confirm: [{ rowId: row!, fill: fillFor(7), record: NO_RECORD }], deleteFillIds: [last], clear: [], stamp: [] })
    expect(f.fills.map((x) => x.id)).toEqual([last + 1])
  })
})
