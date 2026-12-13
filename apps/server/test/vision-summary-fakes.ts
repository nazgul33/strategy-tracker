import type { CallGroup, DecidedRead, MaskGroup, ReadGroup, VisionSummaryRepo } from '../src/domain/vision-summary'
import type { makeVisionRecordsFake } from './vision-records-fakes'

type Records = ReturnType<typeof makeVisionRecordsFake>

/** The summary repository over the in-memory records, with the real one's filters: the strategy's read calls in the period, no `legacy` model or read. */
export function makeVisionSummaryFake(records: Records): VisionSummaryRepo {
  const inPeriod = (calledAt: string, from: string | null, to: string | null) => (from === null || calledAt >= from) && (to === null || calledAt <= to)
  const readCalls = (strategy: string, from: string | null, to: string | null) =>
    records.calls.filter((c) => c.purpose === 'read' && c.strategy === strategy && c.model !== 'legacy' && inPeriod(c.calledAt, from, to))
  const group = <T>(rows: T[], key: (r: T) => string, make: (first: T) => any, add: (g: any, r: T) => void): any[] => {
    const out = new Map<string, any>()
    for (const r of rows) {
      const k = key(r)
      if (!out.has(k)) out.set(k, make(r))
      add(out.get(k), r)
    }
    return [...out.values()]
  }
  const readsOf = (strategy: string, from: string | null, to: string | null) => {
    const calls = new Map(readCalls(strategy, from, to).map((c) => [c.id, c]))
    return records.reads.filter((r) => !r.legacy && calls.has(r.visionCallId)).map((read) => ({ read, call: calls.get(read.visionCallId)! }))
  }
  return {
    async callGroups(strategy, from, to): Promise<CallGroup[]> {
      return group(readCalls(strategy, from, to), (c) => `${c.model}|${c.promptVersion}|${c.outcome}`,
        (c) => ({ model: c.model, promptVersion: c.promptVersion, outcome: c.outcome, calls: 0, fills: 0, invalid: 0 }),
        (g, c) => { g.calls += 1; g.fills += c.fills; g.invalid += c.invalid })
    },
    async maskGroups(from, to): Promise<MaskGroup[]> {
      return group(records.calls.filter((c) => c.purpose === 'mask' && inPeriod(c.calledAt, from, to)), (c) => c.outcome, (c) => ({ outcome: c.outcome, calls: 0 }), (g) => { g.calls += 1 })
    },
    async readGroups(strategy, from, to): Promise<ReadGroup[]> {
      return group(readsOf(strategy, from, to), (x) => `${x.call.model}|${x.call.promptVersion}|${x.read.disposition}`,
        (x) => ({ model: x.call.model, promptVersion: x.call.promptVersion, disposition: x.read.disposition, reads: 0, dateNotRead: 0, feeNotRead: 0 }),
        (g, x) => { g.reads += 1; if (x.read.filledOn === null) g.dateNotRead += 1; if (x.read.fee === null) g.feeNotRead += 1 })
    },
    async decidedReads(strategy, from, to): Promise<DecidedRead[]> {
      const out: DecidedRead[] = []
      for (const { read, call } of readsOf(strategy, from, to)) {
        const latest = records.decisions.filter((d) => d.readId === read.id).sort((a, b) => b.id - a.id)[0]
        if (latest !== undefined) out.push({ model: call.model, promptVersion: call.promptVersion, read: { ...read }, decision: { ...latest } })
      }
      return out
    },
  }
}
