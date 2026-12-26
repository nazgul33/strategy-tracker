import type { ISODate } from '@st/core'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import type { HttpDeps } from './app'

/** Stored closes in the terms of `day`, through the run's split answers the provider has not recorded (a calendar-only answer converts the older closes). */
export async function closesInRunTerms<T extends { tradeDate: string; close: bigint }>(
  repos: HttpDeps['repos'], run: { id: number; ticker: string }, rows: readonly T[], day: ISODate,
): Promise<T[]> {
  const answers = await repos.runSplitRepo.listForRun(run.id)
  if (answers.every((a) => a.kind === 'none')) return [...rows]
  const splits = await repos.priceSplitRepo.listForTicker(run.ticker)
  return rows.map((r) => ({ ...r, close: closeThroughAnswers({ date: r.tradeDate, close: r.close }, answers, splits, day) }))
}
