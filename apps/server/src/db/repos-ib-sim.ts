import { and, asc, count, desc, eq } from 'drizzle-orm'
import type { ISODate } from '@st/core'
import type { IbDayKind, IbSettings } from '@st/strategies/infinite-buying'
import * as s from './schema'
import type { DbOrTx } from './db-type'
import type { IbAssumedFlag } from '../domain/ib/assumed'
import type { IbSimCycleRecord, IbSimDayLight, IbSimDayRecord, IbSimFilled, IbSimHead, IbSimRepo, IbSimRow } from '../sim/ib-sim-types'

const DAY_CHUNK = 100

const lightColumns = {
  date: s.ibSimDays.tradeDate, cycleSeq: s.ibSimDays.cycleSeq, kind: s.ibSimDays.kind, reverseDay: s.ibSimDays.reverseDay, t: s.ibSimDays.t,
  refPrice: s.ibSimDays.refPrice, refSource: s.ibSimDays.refSource, candles: s.ibSimDays.candles, close: s.ibSimDays.close,
  filledJson: s.ibSimDays.filledJson, shares: s.ibSimDays.shares, avg: s.ibSimDays.avg, cashCents: s.ibSimDays.cashCents, flag: s.ibSimDays.flag,
}

type DayRow = typeof s.ibSimDays.$inferSelect
type LightRow = Pick<DayRow, 'cycleSeq' | 'kind' | 'reverseDay' | 't' | 'refPrice' | 'refSource' | 'candles' | 'close' | 'filledJson' | 'shares' | 'avg' | 'cashCents' | 'flag'> & { date: string }

function lightOf(r: LightRow): IbSimDayLight {
  const { filledJson, kind, flag, ...rest } = r
  return { ...rest, kind: kind as IbDayKind, flag: flag as IbAssumedFlag | null, filled: JSON.parse(filledJson) as IbSimFilled }
}

export function getIbSimRepos(db: DbOrTx): { ibSimRepo: IbSimRepo } {
  const ibSimRepo = {
    async insert(head: IbSimHead, cycles: IbSimCycleRecord[], days: IbSimDayRecord[]) {
      const f = head.figures
      return db.transaction(async (tx) => {
        const [res] = await tx.insert(s.ibSimRuns).values({
          ticker: head.ticker, fromDate: head.from, toDate: head.to, firstDay: head.firstDay, lastDay: head.lastDay,
          settingsJson: JSON.stringify(head.settings), poolCents: head.settings.poolCents, costPpm: head.costPpm, engineVersion: head.engineVersion,
          endValueCents: f.endValueCents, resultCents: f.resultCents, cycles: f.cycles, cyclesEnded: f.cyclesEnded, days: f.days,
          reverseDays: f.reverseDays, feesCents: f.feesCents, deepestLossCents: f.deepestLossCents, deepestLossOn: f.deepestLossOn,
          first30mDay: f.first30mDay, stopReason: head.stopReason, stoppedOn: head.stoppedOn,
        })
        const simId = res.insertId
        if (cycles.length) await tx.insert(s.ibSimCycles).values(cycles.map((c) => ({ ...c, simId })))
        for (let i = 0; i < days.length; i += DAY_CHUNK) {
          await tx.insert(s.ibSimDays).values(days.slice(i, i + DAY_CHUNK).map((d) => ({
            simId, cycleSeq: d.cycleSeq, tradeDate: d.date, kind: d.kind, reverseDay: d.reverseDay, t: d.t, refPrice: d.refPrice, refSource: d.refSource,
            candles: d.candles, close: d.close, filledJson: JSON.stringify(d.filled), shares: d.shares, avg: d.avg, cashCents: d.cashCents, flag: d.flag,
            stateJson: d.stateJson, explainJson: d.explainJson, assumedJson: d.assumedJson, assumedExplainJson: d.assumedExplainJson, ordersJson: d.ordersJson,
          })))
        }
        return simId
      })
    },
    async list() {
      const rows = await db.select({
        id: s.ibSimRuns.id, ticker: s.ibSimRuns.ticker, from: s.ibSimRuns.fromDate, to: s.ibSimRuns.toDate,
        poolCents: s.ibSimRuns.poolCents, resultCents: s.ibSimRuns.resultCents, createdAt: s.ibSimRuns.createdAt,
      }).from(s.ibSimRuns).orderBy(desc(s.ibSimRuns.id))
      return rows
    },
    async get(id: number): Promise<IbSimRow | null> {
      const [r] = await db.select().from(s.ibSimRuns).where(eq(s.ibSimRuns.id, id))
      if (!r) return null
      return {
        id: r.id, createdAt: r.createdAt, ticker: r.ticker, from: r.fromDate, to: r.toDate, firstDay: r.firstDay, lastDay: r.lastDay,
        settings: JSON.parse(r.settingsJson) as IbSettings, costPpm: r.costPpm, engineVersion: r.engineVersion,
        figures: {
          endValueCents: r.endValueCents, resultCents: r.resultCents, cycles: r.cycles, cyclesEnded: r.cyclesEnded, days: r.days,
          deepestLossCents: r.deepestLossCents, deepestLossOn: r.deepestLossOn, reverseDays: r.reverseDays, feesCents: r.feesCents, first30mDay: r.first30mDay,
        },
        stopReason: r.stopReason, stoppedOn: r.stoppedOn,
      }
    },
    async cycles(id: number): Promise<IbSimCycleRecord[]> {
      const rows = await db.select().from(s.ibSimCycles).where(eq(s.ibSimCycles.simId, id)).orderBy(asc(s.ibSimCycles.seq))
      return rows.map(({ id: _id, simId: _sim, ...c }) => c)
    },
    async days(id: number, cycleSeq: number, page: { offset: number; limit: number }) {
      const where = and(eq(s.ibSimDays.simId, id), eq(s.ibSimDays.cycleSeq, cycleSeq))
      const rows = await db.select(lightColumns).from(s.ibSimDays).where(where).orderBy(asc(s.ibSimDays.tradeDate)).limit(page.limit).offset(page.offset)
      const [total] = await db.select({ n: count() }).from(s.ibSimDays).where(where)
      return { days: rows.map(lightOf), total: total?.n ?? 0 }
    },
    async day(id: number, date: ISODate): Promise<IbSimDayRecord | null> {
      const [r] = await db.select({
        ...lightColumns, stateJson: s.ibSimDays.stateJson, ordersJson: s.ibSimDays.ordersJson, explainJson: s.ibSimDays.explainJson,
        assumedJson: s.ibSimDays.assumedJson, assumedExplainJson: s.ibSimDays.assumedExplainJson,
      }).from(s.ibSimDays).where(and(eq(s.ibSimDays.simId, id), eq(s.ibSimDays.tradeDate, date)))
      if (!r) return null
      const { stateJson, ordersJson, explainJson, assumedJson, assumedExplainJson, ...light } = r
      return { ...lightOf(light), stateJson, ordersJson, explainJson, assumedJson, assumedExplainJson }
    },
    async remove(id: number) {
      return db.transaction(async (tx) => {
        await tx.delete(s.ibSimDays).where(eq(s.ibSimDays.simId, id))
        await tx.delete(s.ibSimCycles).where(eq(s.ibSimCycles.simId, id))
        const [res] = await tx.delete(s.ibSimRuns).where(eq(s.ibSimRuns.id, id))
        return res.affectedRows > 0
      })
    },
  } satisfies IbSimRepo
  return { ibSimRepo }
}
