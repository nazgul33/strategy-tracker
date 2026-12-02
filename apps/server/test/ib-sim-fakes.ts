import type { IbSimCycleRecord, IbSimDayLight, IbSimDayRecord, IbSimHead, IbSimRepo, IbSimRow } from '../src/sim/ib-sim-types'

export const FAKE_SIM_CREATED_AT = '2027-01-01 00:00:00'

const lightOf = (d: IbSimDayRecord & { simId: number }): IbSimDayLight => {
  const { simId: _id, stateJson: _s, ordersJson: _o, explainJson: _e, assumedJson: _a, assumedExplainJson: _x, ...rest } = d
  return rest
}

/** In-memory ibSimRepo that behaves as the real one: ids from 1, a day or cycle twice in a sim is refused and nothing is kept. */
export function makeIbSimFake() {
  const sims: IbSimRow[] = []
  const cycleRows: (IbSimCycleRecord & { simId: number })[] = []
  const dayRows: (IbSimDayRecord & { simId: number })[] = []
  let nextId = 1

  const repo = {
    async insert(head: IbSimHead, cycles: IbSimCycleRecord[], days: IbSimDayRecord[]) {
      if (new Set(cycles.map((c) => c.seq)).size !== cycles.length) throw new Error('duplicate cycle seq')
      if (new Set(days.map((d) => d.date)).size !== days.length) throw new Error('duplicate trade date')
      const id = nextId++
      sims.push({ ...head, id, createdAt: FAKE_SIM_CREATED_AT })
      for (const c of cycles) cycleRows.push({ ...c, simId: id })
      for (const d of days) dayRows.push({ ...d, simId: id })
      return id
    },
    async list() {
      return structuredClone([...sims].sort((a, b) => b.id - a.id).map((r) => ({
        id: r.id, ticker: r.ticker, from: r.from, to: r.to, poolCents: r.settings.poolCents, resultCents: r.figures.resultCents, createdAt: r.createdAt,
      })))
    },
    async get(id: number) { return structuredClone(sims.find((r) => r.id === id) ?? null) },
    async cycles(id: number) {
      return structuredClone(cycleRows.filter((c) => c.simId === id).sort((a, b) => a.seq - b.seq).map(({ simId: _id, ...c }) => c))
    },
    async days(id: number, cycleSeq: number, page: { offset: number; limit: number }) {
      const all = dayRows.filter((d) => d.simId === id && d.cycleSeq === cycleSeq).sort((a, b) => (a.date < b.date ? -1 : 1))
      return { days: structuredClone(all.slice(page.offset, page.offset + page.limit).map(lightOf)), total: all.length }
    },
    async day(id: number, date: string) {
      const d = dayRows.find((r) => r.simId === id && r.date === date)
      if (!d) return null
      const { simId: _id, ...rest } = d
      return structuredClone(rest)
    },
    async remove(id: number) {
      const at = sims.findIndex((r) => r.id === id)
      if (at < 0) return false
      sims.splice(at, 1)
      for (let i = cycleRows.length - 1; i >= 0; i--) if (cycleRows[i]!.simId === id) cycleRows.splice(i, 1)
      for (let i = dayRows.length - 1; i >= 0; i--) if (dayRows[i]!.simId === id) dayRows.splice(i, 1)
      return true
    },
  } satisfies IbSimRepo

  return { repo, sims, cycleRows, dayRows }
}
