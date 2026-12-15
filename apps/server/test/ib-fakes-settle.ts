import {
  IbDayChangedError,
  type IbClosing, type IbCorrectionRow, type IbFillRow, type IbSettledDayRepo, type IbSettledDayRow, type IbSettledHow, type IbSettleRecord, type IbSettleRepo, type IbSettleRow, type NewIbFill,
} from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'

const FAKE_AT_MS = Date.parse(`${FAKE_CREATED_AT.replace(' ', 'T')}Z`)

type Days = { tradeDate: string; how: IbSettledHow }[]

/**
 * The settled-day and settle-record repositories over the fake's own arrays, written as the real ones are (`repos-ib-settle.ts`). A fill's link
 * to its record is kept aside in `fillSettle` (a fill row has no such field); the marks carry theirs in `settleId`.
 */
export function makeIbSettleFake(store: { fills: IbFillRow[]; settled: IbSettledDayRow[]; corrections: IbCorrectionRow[]; addFill: (f: NewIbFill) => number }) {
  /** The records as written; the repositories answer them with `fillIds` read again, as the real ones read it, so an edit or a delete shows. */
  const settles: IbSettleRow[] = []
  const fillSettle = new Map<number, number>()
  let lastId = 0

  const mark = (runId: number, tradeDate: string, how: IbSettledHow, settleId: number | null) => {
    if (!store.settled.some((d) => d.runId === runId && d.tradeDate === tradeDate)) store.settled.push({ runId, tradeDate, how, settleId, createdAt: FAKE_CREATED_AT })
  }
  const foreignFill = (runId: number, fills: NewIbFill[]) => {
    const foreign = fills.find((f) => f.runId !== runId)
    if (foreign !== undefined) throw new Error(`ib settle for run ${runId} was given a fill of run ${foreign.runId}`)
  }
  const highOf = (rows: { id: number; runId: number }[], runId: number) => Math.max(0, ...rows.filter((r) => r.runId === runId).map((r) => r.id))
  /** The fills that carry the record's id and are still there: an edited fill keeps its link, a deleted one has none left. */
  const fillIdsOf = (runId: number, settleId: number) =>
    store.fills.filter((f) => f.runId === runId && fillSettle.get(f.id) === settleId).map((f) => f.id).sort((a, b) => a - b)
  const viewOf = (r: IbSettleRow): IbSettleRow => {
    const fillIds = fillIdsOf(r.runId, r.id)
    return { ...r, fillCount: fillIds.length, fillIds }
  }

  const writeSettle = (runId: number, record: IbSettleRecord, days: Days, fills: NewIbFill[], deleteIds: readonly number[] = []): { settleId: number | null; fillIds: number[] } => {
    foreignFill(runId, fills)
    if (days.length === 0 && fills.length === 0 && deleteIds.length === 0 && !record.endedCycle) return { settleId: null, fillIds: [] }
    // All or nothing, as the real transaction: a delete id that is not a fill of the run stops the settle before anything changes.
    const gone = new Set(deleteIds)
    if ([...gone].some((fillId) => !store.fills.some((f) => f.id === fillId && f.runId === runId))) throw new IbDayChangedError()
    for (let j = store.fills.length - 1; j >= 0; j--) {
      if (gone.has(store.fills[j]!.id) && store.fills[j]!.runId === runId) {
        fillSettle.delete(store.fills[j]!.id)
        store.fills.splice(j, 1)
      }
    }
    const id = ++lastId
    const fillIds = fills.map((f) => {
      const fillId = store.addFill(f)
      fillSettle.set(fillId, id)
      return fillId
    })
    for (const d of days) mark(runId, d.tradeDate, d.how, id)
    settles.push({
      id, runId, cycleId: record.cycleId, how: record.how, endedCycle: record.endedCycle, fillHighId: highOf(store.fills, runId),
      correctionHighId: highOf(store.corrections, runId), at: FAKE_AT_MS, fillCount: fillIds.length, fillIds,
    })
    return { settleId: id, fillIds }
  }

  /** The closing record of an accepted cycle end, as `writeClosing` writes it. */
  const closeIn = (runId: number, closing: IbClosing) =>
    writeSettle(runId, { cycleId: closing.cycleId, how: 'close', endedCycle: true }, closing.days.map((tradeDate) => ({ tradeDate, how: 'assumed' as const })), closing.fills)

  /**
   * `write` and, with a closing, its record: all or nothing, as one transaction. The stores `write` and the closing change are put back when
   * either throws.
   */
  const withClosing = <T>(runId: number, closing: IbClosing | undefined, write: () => T): T => {
    if (closing === undefined) return write()
    const copy = <R extends object>(rows: R[]): R[] => rows.map((x) => ({ ...x }))
    const saved = { fills: copy(store.fills), settled: copy(store.settled), corrections: copy(store.corrections), settles: copy(settles), fillSettle: new Map(fillSettle), lastId }
    try {
      const out = write()
      closeIn(runId, closing)
      return out
    } catch (e) {
      store.fills.splice(0, store.fills.length, ...saved.fills)
      store.settled.splice(0, store.settled.length, ...saved.settled)
      store.corrections.splice(0, store.corrections.length, ...saved.corrections)
      settles.splice(0, settles.length, ...saved.settles)
      fillSettle.clear()
      for (const [k, v] of saved.fillSettle) fillSettle.set(k, v)
      lastId = saved.lastId
      throw e
    }
  }

  const ibSettledDayRepo = {
    async listForRun(runId: number) {
      return store.settled.filter((d) => d.runId === runId).sort((a, b) => (a.tradeDate < b.tradeDate ? -1 : 1)).map((d) => ({ ...d }))
    },
    async mark(runId: number, tradeDate: string, how: IbSettledHow) { mark(runId, tradeDate, how, null) },
    async settle(runId: number, record: IbSettleRecord, days: Days, fills: NewIbFill[], deleteIds: readonly number[] = []) { return writeSettle(runId, record, days, fills, deleteIds) },
  } satisfies IbSettledDayRepo

  const ibSettleRepo = {
    async latestForCycle(runId: number, cycleId: number) {
      const r = settles.filter((x) => x.runId === runId && x.cycleId === cycleId).sort((a, b) => b.id - a.id)[0]
      return r === undefined ? null : viewOf(r)
    },
    async get(runId: number, id: number) {
      const r = settles.find((x) => x.runId === runId && x.id === id)
      return r === undefined ? null : viewOf(r)
    },
    async undo(runId: number, id: number) {
      const i = settles.findIndex((x) => x.runId === runId && x.id === id)
      if (i < 0) return false
      const gone = new Set(fillIdsOf(runId, id))
      for (let j = store.fills.length - 1; j >= 0; j--) if (gone.has(store.fills[j]!.id)) store.fills.splice(j, 1)
      for (const fillId of [...fillSettle.keys()]) if (fillSettle.get(fillId) === id) fillSettle.delete(fillId)
      for (let j = store.settled.length - 1; j >= 0; j--) if (store.settled[j]!.runId === runId && store.settled[j]!.settleId === id) store.settled.splice(j, 1)
      settles.splice(i, 1)
      return true
    },
  } satisfies IbSettleRepo

  return { ibSettledDayRepo, ibSettleRepo, settles, fillSettle, writeSettle, withClosing }
}
