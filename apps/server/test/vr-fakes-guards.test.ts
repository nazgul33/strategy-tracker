import { describe, test, expect } from 'bun:test'
import { VrPendingChangedError, type NewVrFill, type NewVrPending } from '../src/domain/vr/repo-types'
import { makeVrFakes } from './vr-fakes'
import { NO_RECORD } from './decision-fakes'

const pendingRow = (runId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
  ({ runId, captureId: 1, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
const fillFor = (runId: number, over: Partial<NewVrFill> = {}): NewVrFill =>
  ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', ...over })
const shown = { captureId: 5, runId: 7, filledOn: '2026-11-03', side: 'buy' as const }

describe('fake insertCapture refuses what the database repo refuses', () => {
  test('a pendingIndex that is not an integer writes nothing', async () => {
    const f = makeVrFakes()
    for (const pendingIndex of [0.5, Number.NaN, 1.5]) {
      await expect(f.repos.vrPendingRepo.insertCapture([pendingRow(7), pendingRow(7)], [{ ...shown, pendingIndex }])).rejects.toThrow('pendingIndex')
    }
    expect(f.pending).toHaveLength(0)
    expect(f.shown).toHaveLength(0)
  })

  test('a shown record with neither a fill nor a pending row after resolution writes nothing', async () => {
    const f = makeVrFakes()
    await expect(f.repos.vrPendingRepo.insertCapture([pendingRow(7)], [{ ...shown, pendingIndex: 0 }, shown])).rejects.toThrow('fillId')
    expect(f.pending).toHaveLength(0)
    expect(f.shown).toHaveLength(0)
    await expect(f.repos.vrPendingRepo.insertCapture([], [{ ...shown, fillId: null, pendingId: null }])).rejects.toThrow('fillId')
    expect(await f.repos.vrPendingRepo.insertCapture([pendingRow(7)], [{ ...shown, pendingIndex: 0 }, { ...shown, fillId: 3 }, { ...shown, pendingId: 9 }])).toHaveLength(1)
    expect(f.shown).toHaveLength(3)
  })
})

describe('fake writeDay refuses duplicate ids as the database does', () => {
  async function world() {
    const f = makeVrFakes()
    const [a, b] = await f.repos.vrPendingRepo.insertMany([pendingRow(7), pendingRow(7)]) as [number, number]
    const typed = await f.repos.vrFillRepo.insert(fillFor(7, { source: 'manual' }))
    return { f, a, b, typed }
  }

  test('a row id twice throws VrPendingChangedError and writes nothing', async () => {
    const { f, a, typed } = await world()
    await expect(f.repos.vrPendingRepo.writeDay({ runId: 7, confirm: [{ rowId: a, fill: fillFor(7), record: NO_RECORD }, { rowId: a, fill: fillFor(7), record: NO_RECORD }], deleteFillIds: [typed], clear: [], stamp: [] })).rejects.toBeInstanceOf(VrPendingChangedError)
    expect(f.fills.map((x) => x.id)).toEqual([typed])
    expect(f.pending.map((p) => p.status)).toEqual(['pending', 'pending'])
  })

  test('a fill id twice throws VrPendingChangedError and writes nothing', async () => {
    const { f, a, typed } = await world()
    await expect(f.repos.vrPendingRepo.writeDay({ runId: 7, confirm: [{ rowId: a, fill: fillFor(7), record: NO_RECORD }], deleteFillIds: [typed, typed], clear: [], stamp: [] })).rejects.toBeInstanceOf(VrPendingChangedError)
    expect(f.fills.map((x) => x.id)).toEqual([typed])
    expect(f.pending.map((p) => p.status)).toEqual(['pending', 'pending'])
  })

  test('distinct ids still work', async () => {
    const { f, a, b, typed } = await world()
    await f.repos.vrPendingRepo.writeDay({ runId: 7, confirm: [{ rowId: a, fill: fillFor(7), record: NO_RECORD }, { rowId: b, fill: fillFor(7), record: NO_RECORD }], deleteFillIds: [typed], clear: [], stamp: [] })
    expect(f.pending.map((p) => p.status)).toEqual(['confirmed', 'confirmed'])
    expect(f.fills).toHaveLength(2)
  })
})
