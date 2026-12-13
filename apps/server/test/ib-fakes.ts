import { INFINITE_BUYING, type IbOrder, type IbSettings } from '@st/strategies/infinite-buying'
import { normTicker } from '../src/db/repos-bars'
import { lightFields, loggedSeq, type IbLogLightRaw } from '../src/domain/ib/log-light'
import type { IbSentOrders } from '../src/domain/ib/sent-orders'
import type { PriceBarRepo, RunStatus } from '../src/domain/repo-types'
import {
  IbNameTakenError,
  type IbClosing, type IbCorrectionRepo, type IbCorrectionRow, type IbCycleRepo, type IbCycleRow, type IbDayLogRepo, type IbDayLogRow, type IbDayLogRowAt, type IbDayNoticeKind, type IbDayNoticeRepo, type IbDelivery, type IbFillPatch,
  type IbFillRepo, type IbFillRow, type IbHoldRepo, type IbHoldRow, type IbLogKind, type IbLogLight, type IbRefPriceRepo, type IbRefPriceRow, type IbRepos,
  type IbRunRepo, type IbRunRow, type IbVisionReviewRepo, type IbVisionReviewRow, type IbSentRow, type IbSettledDayRow, type NewIbCorrection, type NewIbCycle, type NewIbDayLog,
  type NewIbFill, type IbReverseRewrite, type NewIbRun,
} from '../src/domain/ib/repo-types'
import type { SharedRunRow } from '../src/domain/vr/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'
import { makeIbInsertMany } from './ib-fakes-many'
import { makeIbRebook } from './ib-fakes-rebook'
import { makeIbSettleFake } from './ib-fakes-settle'
import { makeIbPendingFake, type KeepStore } from './ib-pending-fakes'
import { makeIbReverseFake } from './ib-fakes-reverse-repo'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import type { CaptureReadRepo } from '../src/domain/vision-records-types'
import type { Expect, IsNever, ArityMismatches } from './type-assert'

// IB run ids start above every run id the host fakes hand out or tests pick by hand (VR starts at 100_000).
export const IB_FAKE_RUN_ID_BASE = 200_000

/** The fields the real repository extracts in SQL from a state, read in JavaScript: it mirrors the SQL only for JSON the app writes (`3.0` would be DOUBLE in SQL, and is the integer 3 here). */
function lightRawOf(stateJson: string): IbLogLightRaw {
  let state: unknown
  try { state = JSON.parse(stateJson) } catch { state = null }
  const at = (o: unknown, k: string): unknown => (typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>)[k] : undefined)
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const ref = at(state, 'ref')
  const day = at(state, 'reverseDay')
  return {
    kind: str(at(state, 'kind')), reverseDay: typeof day === 'number' && Number.isInteger(day) ? day : null, t: str(at(state, 't')),
    refPrice: str(at(ref, 'price')), refSource: str(at(ref, 'source')), lastClose: str(at(state, 'lastClose')),
  }
}

// One counter per store, like AUTO_INCREMENT: an id is never handed out again after a delete, and a row a test pushes by hand with a higher id is respected.
const idSource = () => {
  let last = 0
  return (rows: { id: number }[]) => (last = Math.max(last, ...rows.map((r) => r.id)) + 1)
}
const byDateThenId = <T extends { id: number }>(date: (r: T) => string) => (a: T, b: T) => (date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : a.id - b.id)

/** A day's sent orders made by hand, as `sentOrdersOf` reads them from one row (id 0, written at 0). */
export const sentOrdersOfOrders = (tradeDate: string, orders: IbOrder[] | null, cycleSeq: number | null = 1): IbSentOrders =>
  ({ tradeDate, cycleSeq, orders, rows: [{ id: 0, sentAt: 0, cycleSeq, orders, delivery: null }] })

/**
 * In-memory IB repositories. `otherRuns` is read on every call, so rows a test pushes later are found. The repositories carry the split
 * calendar that IB reads (`calendar`: the host's own fake, so that one table serves both; its own by default) and the candles it reads
 * (`priceBarRepo`: the host's own fake; by default one that has no candle).
 */
export function makeIbFakes(opts: {
  otherRuns?: () => SharedRunRow[]; images?: KeepStore; records?: { captureReadRepo: CaptureReadRepo }; calendar?: ReturnType<typeof makeSplitCalendarFake>; priceBarRepo?: Pick<PriceBarRepo, 'barsOn'>
} = {}) {
  const other = opts.otherRuns ?? (() => [])
  const cal = opts.calendar ?? makeSplitCalendarFake()
  const priceBarRepo = opts.priceBarRepo ?? { async barsOn() { return [] } }
  const images = opts.images ?? []
  const runs: IbRunRow[] = []
  const cycles: IbCycleRow[] = []
  const fills: IbFillRow[] = []
  const corrections: IbCorrectionRow[] = []
  const holds: IbHoldRow[] = []
  const refs: IbRefPriceRow[] = []
  const logs: IbDayLogRow[] = []
  const settled: IbSettledDayRow[] = []
  const notices: { runId: number; tradeDate: string; kind: IbDayNoticeKind }[] = []
  const visionReviews: IbVisionReviewRow[] = []
  const reverse = makeIbReverseFake(cycles, runs)
  const cycleId = idSource()
  const fillId = idSource()
  // The shares column is an INT: a larger value is refused, as the real repository refuses it.
  const addFill = (f: NewIbFill): number => { if (f.shares > 2 ** 31 - 1) throw new Error(`ib fill shares ${f.shares} is out of range`); const id = fillId(fills); fills.push({ ...f, dayPart: f.dayPart ?? 'close', id, createdAt: FAKE_CREATED_AT }); return id }
  const settleFake = makeIbSettleFake({ fills, settled, corrections, addFill })
  const correctionId = idSource()
  const holdId = idSource()
  const logId = idSource()

  const ibRunRepo = {
    async list() { return runs.map((r) => ({ ...r })).sort((a, b) => a.id - b.id) },
    async get(id: number) { const r = runs.find((x) => x.id === id); return r ? { ...r } : null },
    async create(input: NewIbRun) {
      if (other().some((r) => r.name === input.name) || runs.some((r) => r.name === input.name)) throw new IbNameTakenError(input.name)
      const id = Math.max(IB_FAKE_RUN_ID_BASE, ...runs.map((r) => r.id), ...other().map((r) => r.id)) + 1
      runs.push({
        id, strategyKey: INFINITE_BUYING, ticker: input.ticker, name: input.name, costPpm: input.costPpm, status: 'active', createdAt: FAKE_CREATED_AT,
        splits: input.splits, poolCents: input.poolCents, volatilityPpm: input.volatilityPpm, compounding: input.compounding,
        takeProfitPpm: input.takeProfitPpm, takeProfitType: input.takeProfitType, acceptancePpm: input.acceptancePpm, firstBigPpm: input.firstBigPpm,
        midBigPpm: input.midBigPpm, ladderCoverPpm: input.ladderCoverPpm, ladderMaxRows: input.ladderMaxRows, holdReason: null,
        assumeFrom: input.startDate, closedOn: null, ...(input.reverseAboveTenths == null ? {} : { reverseAboveTenths: input.reverseAboveTenths }),
        ...(input.reverseOnPrice ? { reverseOnPrice: true } : {}),
      })
      cycles.push({
        id: cycleId(cycles), runId: id, seq: 1, startDate: input.startDate, poolCents: input.poolCents, surplusCents: 0, splits: input.splits,
        volatilityPpm: input.volatilityPpm, costPpm: input.costPpm, openFillId: 0, createdAt: FAKE_CREATED_AT,
        ...(input.reverseAboveTenths == null ? {} : { reverseAboveTenths: input.reverseAboveTenths }),
        ...(input.reverseOnPrice ? { reverseOnPrice: true } : {}),
      })
      return id
    },
    async updateStatus(id: number, status: RunStatus, holdReason: 'split-suspected' | null, closedOn?: string) {
      const r = runs.find((x) => x.id === id)
      if (r) { r.status = status; r.holdReason = holdReason; if (status === 'closed' && closedOn !== undefined) r.closedOn ??= closedOn }
    },
    async updateSettings(id: number, v: IbSettings, costPpm: number | undefined, rewrite?: IbReverseRewrite, latestEnded = false) {
      const r = runs.find((x) => x.id === id)
      if (rewrite !== undefined) {
        if (rewrite.runId !== id) throw new Error(`ib reverse rewrite for run ${rewrite.runId} was given with the settings of run ${id}`)
        if (r) reverse.checkRewrite(id, rewrite)
      }
      if (!r) return
      Object.assign(r, {
        splits: v.splits, poolCents: v.poolCents, volatilityPpm: v.volatilityPpm, compounding: v.compounding, takeProfitPpm: v.takeProfitPpm,
        takeProfitType: v.takeProfitType, acceptancePpm: v.acceptancePpm, firstBigPpm: v.firstBigPpm, midBigPpm: v.midBigPpm,
        ladderCoverPpm: v.ladderCoverPpm, ladderMaxRows: v.ladderMaxRows,
        ...(costPpm === undefined ? {} : { costPpm }),
      })
      if (v.reverseAboveTenths === null) delete r.reverseAboveTenths
      else if (v.reverseAboveTenths !== undefined) r.reverseAboveTenths = v.reverseAboveTenths
      if (v.reverseOnPrice === false) delete r.reverseOnPrice
      else if (v.reverseOnPrice === true) r.reverseOnPrice = true
      const latest = cycles.filter((c) => c.runId === id).sort((a, b) => b.seq - a.seq)[0]
      if (latest && costPpm !== undefined && !latestEnded) latest.costPpm = costPpm
      if (rewrite !== undefined) reverse.applyRewrite(rewrite)
    },
  } satisfies IbRunRepo

  const ibCycleRepo = {
    async listForRun(runId: number) { return cycles.filter((c) => c.runId === runId).sort((a, b) => a.seq - b.seq).map((c) => ({ ...c })) },
    async latest(runId: number) {
      const rows = cycles.filter((c) => c.runId === runId).sort((a, b) => b.seq - a.seq)
      return rows[0] ? { ...rows[0] } : null
    },
    async open(cycle: NewIbCycle) {
      if (cycles.some((c) => c.runId === cycle.runId && c.seq === cycle.seq)) throw new Error('duplicate (runId, seq)')
      const id = cycleId(cycles)
      cycles.push({ ...cycle, id, createdAt: FAKE_CREATED_AT })
      return id
    },
  } satisfies IbCycleRepo

  const ibFillRepo = {
    async listForRun(runId: number) { return fills.filter((f) => f.runId === runId).sort(byDateThenId((f) => f.filledOn)).map((f) => ({ ...f })) },
    async get(runId: number, id: number) { const f = fills.find((x) => x.id === id && x.runId === runId); return f ? { ...f } : null },
    async insert(f: NewIbFill, closing?: IbClosing) {
      return settleFake.withClosing(f.runId, closing, () => addFill(f))
    },
    insertMany: makeIbInsertMany({ fills, settle: settleFake, addFill }),
    async update(runId: number, id: number, p: IbFillPatch, closing?: IbClosing) {
      settleFake.withClosing(runId, closing, () => {
        const f = fills.find((x) => x.id === id && x.runId === runId)
        if (f) Object.assign(f, { side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind, dayPart: p.dayPart ?? f.dayPart, source: f.source === 'assumed' ? 'manual' : f.source })
      })
    },
    async deleteById(runId: number, id: number, closing?: IbClosing) {
      settleFake.withClosing(runId, closing, () => {
        const i = fills.findIndex((x) => x.id === id && x.runId === runId)
        if (i >= 0) fills.splice(i, 1)
      })
    },
    rebook: makeIbRebook({
      fills, cycles, settled, corrections, settle: settleFake, addFill,
      openCycle: (c: NewIbCycle) => { const id = cycleId(cycles); cycles.push({ ...c, id, createdAt: FAKE_CREATED_AT }); return id },
    }),
  } satisfies IbFillRepo

  const ibCorrectionRepo = {
    async listForRun(runId: number) { return corrections.filter((c) => c.runId === runId).sort(byDateThenId((c) => c.effectiveOn)).map((c) => ({ ...c })) },
    async insert(c: NewIbCorrection, closing?: IbClosing) {
      return settleFake.withClosing(c.runId, closing, () => { const id = correctionId(corrections); corrections.push({ ...c, id, createdAt: FAKE_CREATED_AT }); return id })
    },
    async deleteById(runId: number, id: number) {
      const i = corrections.findIndex((x) => x.id === id && x.runId === runId)
      if (i >= 0) corrections.splice(i, 1)
    },
  } satisfies IbCorrectionRepo

  const ibHoldRepo = {
    async listForRun(runId: number) { return holds.filter((h) => h.runId === runId).sort(byDateThenId((h) => h.fromDate)).map((h) => ({ ...h })) },
    async insert(h: Omit<IbHoldRow, 'id'>) { const id = holdId(holds); holds.push({ ...h, id }); return id },
    async closeOpen(runId: number, toDate: string) {
      const open = holds.filter((h) => h.runId === runId && h.toDate === null)
      for (const h of open) h.toDate = toDate
      return open.length
    },
    async removeDayHold(runId: number, day: string) {
      const gone = holds.filter((h) => h.runId === runId && h.reason === 'no-data' && h.fromDate === day)
      for (const h of gone) holds.splice(holds.indexOf(h), 1)
      return gone.length
    },
  } satisfies IbHoldRepo

  const ibRefPriceRepo = {
    async get(ticker: string, tradeDate: string) {
      const r = refs.find((x) => x.ticker === normTicker(ticker) && x.tradeDate === tradeDate)
      return r ? { ...r } : null
    },
    async insertIfAbsent(row: IbRefPriceRow) {
      // A round trip, as the real repository makes one: another insert can start before this one is stored. The check and the store stay one step, as one INSERT IGNORE is.
      await Promise.resolve()
      const ticker = normTicker(row.ticker)
      const hit = refs.find((x) => x.ticker === ticker && x.tradeDate === row.tradeDate)
      if (hit) return { row: { ...hit }, inserted: false }
      const stored = { ticker, tradeDate: row.tradeDate, price: row.price, source: row.source }
      refs.push(stored)
      return { row: { ...stored }, inserted: true }
    },
  } satisfies IbRefPriceRepo

  // `sentAt` is the row's `createdAt` ('YYYY-MM-DD HH:MM:SS', UTC) as epoch seconds, as the real repository reads it; a test sets `createdAt` of a
  // pushed row to move it. Another form would read as NaN, and every comparison with a candle's time would then be false: it throws instead.
  const sentAtOf = (r: IbDayLogRow): number => {
    const ms = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(r.createdAt) ? Date.parse(`${r.createdAt.replace(' ', 'T')}Z`) : Number.NaN
    if (Number.isNaN(ms)) throw new Error(`ib day log ${r.id}: createdAt '${r.createdAt}' is not 'YYYY-MM-DD HH:MM:SS'`)
    return ms / 1000
  }
  const sentRows = (match: (r: IbDayLogRow) => boolean): IbSentRow[] =>
    logs.filter((r) => match(r) && (r.kind === 'morning' || r.kind === 'resend')).sort((a, b) => a.id - b.id)
      .map((r) => ({ id: r.id, tradeDate: r.tradeDate, ordersJson: r.ordersJson, cycleSeq: loggedSeq(r.stateJson), sentAt: sentAtOf(r), delivery: r.delivery }))
  const ibDayLogRepo = {
    async insert({ at, ...row }: NewIbDayLog) {
      const id = logId(logs)
      logs.push({ ...row, delivery: row.delivery ?? null, id, createdAt: at === undefined ? FAKE_CREATED_AT : new Date(at * 1000).toISOString().slice(0, 19).replace('T', ' ') })
      return id
    },
    async get(runId: number, id: number) { const r = logs.find((x) => x.id === id && x.runId === runId); return r ? { ...r } : null },
    async latestForDate(runId: number, tradeDate: string, kinds: readonly IbLogKind[]) {
      const rows = logs.filter((r) => r.runId === runId && r.tradeDate === tradeDate && kinds.includes(r.kind)).sort((a, b) => b.id - a.id)
      return rows[0] ? { ...rows[0] } : null
    },
    async listSent(runId: number, from: string) { return sentRows((r) => r.runId === runId && r.tradeDate >= from) },
    async sentForDates(runId: number, tradeDates: readonly string[]) { return sentRows((r) => r.runId === runId && tradeDates.includes(r.tradeDate)) },
    async setDelivery(id: number, delivery: IbDelivery) { const r = logs.find((x) => x.id === id); if (r) r.delivery = delivery },
    async sweepPendingDelivery() { const p = logs.filter((r) => r.delivery === 'pending'); for (const r of p) r.delivery = 'none'; return p.length },
    async listLight(runId: number): Promise<IbLogLight[]> {
      return logs.filter((r) => r.runId === runId).sort((a, b) => a.id - b.id)
        .map((r) => ({ id: r.id, tradeDate: r.tradeDate, kind: r.kind, at: sentAtOf(r), cycleSeq: loggedSeq(r.stateJson), ...lightFields(lightRawOf(r.stateJson)) }))
    },
    async listForDate(runId: number, tradeDate: string): Promise<IbDayLogRowAt[]> {
      return logs.filter((r) => r.runId === runId && r.tradeDate === tradeDate).sort((a, b) => a.id - b.id).map((r) => ({ ...r, at: sentAtOf(r) }))
    },
  } satisfies IbDayLogRepo

  const { ibSettledDayRepo, ibSettleRepo, settles, fillSettle } = settleFake

  const ibDayNoticeRepo = {
    async has(runId: number, tradeDate: string, kind: IbDayNoticeKind) { return notices.some((n) => n.runId === runId && n.tradeDate === tradeDate && n.kind === kind) },
    async put(runId: number, tradeDate: string, kind: IbDayNoticeKind) {
      if (!notices.some((n) => n.runId === runId && n.tradeDate === tradeDate && n.kind === kind)) notices.push({ runId, tradeDate, kind })
    },
    async remove(runId: number, tradeDate: string, kind: IbDayNoticeKind) { for (let i = notices.length - 1; i >= 0; i--) if (notices[i]!.runId === runId && notices[i]!.tradeDate === tradeDate && notices[i]!.kind === kind) notices.splice(i, 1) },
  } satisfies IbDayNoticeRepo

  const ibVisionReviewRepo = {
    async listForCaptures(captureIds: number[]) { return visionReviews.filter((r) => captureIds.includes(r.captureId)).sort((a, b) => a.id - b.id).map((r) => ({ ...r })) },
    async deleteFor(captureId: number) {
      for (let i = visionReviews.length - 1; i >= 0; i--) if (visionReviews[i]!.captureId === captureId) visionReviews.splice(i, 1)
    },
    async discard(captureId: number) {
      const i = images.findIndex((x) => x.captureId === captureId && x.keep)
      if (i < 0 || !visionReviews.some((r) => r.captureId === captureId)) return false
      images.splice(i, 1)
      for (let j = visionReviews.length - 1; j >= 0; j--) if (visionReviews[j]!.captureId === captureId) visionReviews.splice(j, 1)
      return true
    },
  } satisfies IbVisionReviewRepo

  const { ibPendingRepo, pending } = makeIbPendingFake(ibFillRepo, visionReviews, images, opts.records) // through the object: a test that replaces ibFillRepo.insert is seen by confirm

  const repos = {
    ibRunRepo, ibCycleRepo, ibFillRepo, ibCorrectionRepo, ibHoldRepo, ibRefPriceRepo, ibDayLogRepo, ibSettledDayRepo, ibSettleRepo, ibDayNoticeRepo, ibPendingRepo, ibVisionReviewRepo,
    ibReverseChangeRepo: reverse.ibReverseChangeRepo, splitCalendarRepo: cal.splitCalendarRepo, priceBarRepo,
  }
  /** The closing record of an accepted cycle end written by itself, for the fake price-split repository's removal (one transaction there). */
  const closeIn = (runId: number, closing: IbClosing) => settleFake.withClosing(runId, closing, () => undefined)
  /** The corrections as the fake price-split repository's owner answers write them, in its one transaction (`IbAnswerHooks` of `price-split-fakes.ts`). */
  const answers = {
    insert(entry: NewIbCorrection) {
      // the column is an enum: any other kind is refused as the database refuses it
      if (!['split', 'manual', 'none', 'cash'].includes(entry.kind)) throw new Error(`ib correction kind '${entry.kind}' is not one of split, manual, none, cash`)
      const id = correctionId(corrections)
      corrections.push({ ...entry, id, createdAt: FAKE_CREATED_AT })
      return id
    },
    deleteById(runId: number, id: number) {
      const i = corrections.findIndex((x) => x.id === id && x.runId === runId)
      if (i >= 0) corrections.splice(i, 1)
    },
    move(ids: readonly number[], day: string) { for (const c of corrections) if (ids.includes(c.id)) c.effectiveOn = day },
    snapshot() {
      const saved = corrections.map((c) => ({ ...c }))
      return () => { corrections.splice(0, corrections.length, ...saved) }
    },
  }
  return { repos, runs, cycles, fills, corrections, holds, refs, logs, settled, settles, fillSettle, notices, pending, visionReviews, reverseChanges: reverse.changes, cal, closeIn, answers }
}

type _ib = Expect<IsNever<ArityMismatches<ReturnType<typeof makeIbFakes>['repos'], IbRepos>>>
