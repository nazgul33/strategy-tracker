import type { BrokerEvidence, BrokerEvidenceRepo } from '../src/domain/pending-evidence'

export function fakeBrokerEvidenceRepo(list: readonly BrokerEvidence[]): BrokerEvidenceRepo & { calls: number[][] } {
  const calls: number[][] = []
  return {
    calls,
    async forFills(ids) {
      calls.push([...ids])
      return new Map(list.filter((e) => ids.includes(e.brokerFillId)).map((e) => [e.brokerFillId, e]))
    },
  }
}
