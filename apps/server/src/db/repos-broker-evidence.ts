import type { DbOrTx } from './db-type'
import type { BrokerEvidenceRepo } from '../domain/pending-evidence'

export const noBrokerEvidenceRepo: BrokerEvidenceRepo = { async forFills() { return new Map() } }

export function getBrokerEvidenceRepos(_db: DbOrTx): { brokerEvidenceRepo: BrokerEvidenceRepo } {
  return { brokerEvidenceRepo: noBrokerEvidenceRepo }
}
