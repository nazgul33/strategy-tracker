import type { SplitHoldRunView } from '@st/telegram/split-holds'
import { renderSplitHoldAnswer } from '@st/telegram/split-holds'
import type { Lang } from '@st/telegram/i18n'
import type { SplitAnswerRepos, SplitRunRef } from '../domain/run-split-answer'
import type { RunSplitAnswerRow } from '../domain/run-split-types'

type NamedRepos = Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo'>

/** The run and the split a hold text is about: the label, the id and the run's name (read from its own strategy's repository). */
export async function splitRunView(repos: NamedRepos, run: SplitRunRef, split: { effectiveOn: string; numerator: number | null; denominator: number | null }): Promise<SplitHoldRunView> {
  const row = run.strategy === 'mr' ? await repos.runRepo.get(run.id) : await repos.vrRunRepo.get(run.id)
  return { strategy: run.strategy === 'mr' ? 'MR' : 'VR', runId: run.id, name: row?.name ?? '', ticker: run.ticker, ...split }
}

/** The stored answer, worded for the owner. */
export async function storedAnswerText(repos: NamedRepos, run: SplitRunRef, answer: RunSplitAnswerRow, lang: Lang): Promise<string> {
  const view = await splitRunView(repos, run, answer)
  return renderSplitHoldAnswer({ ...view, kind: answer.kind, sharesBefore: answer.sharesBefore, sharesAfter: answer.sharesAfter, cashInLieuCents: answer.cashInLieuCents }, lang)
}
