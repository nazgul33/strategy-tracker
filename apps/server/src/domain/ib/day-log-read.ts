import type { IbDayLogHead, IbDayLogRepo, IbDayLogRow } from './repo-types'

/** The whole row of a head `latestForDate` found (its state, orders and explanation too); null for no head. */
export async function withTexts(repo: Pick<IbDayLogRepo, 'get'>, head: IbDayLogHead | null): Promise<IbDayLogRow | null> {
  return head === null ? null : repo.get(head.runId, head.id)
}
