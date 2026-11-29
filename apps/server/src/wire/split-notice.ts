import type { Lang } from '@st/telegram/i18n'
import { renderSplitRecorded, renderSplitRecordedHead, type SplitRecordedView } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import type { IbCorrectionRepo } from '../domain/ib/repo-types'
import { differingRatio, splitAnswerOn } from '../domain/ib/splits'
import type { NewPriceSplit } from '../domain/repo-types'
import { broadcastNotice, type BroadcastDeps } from './broadcast'

interface RunLine { id: number; name: string; ticker: string; status: string }
interface RunLister { list(): Promise<RunLine[]> }
interface Run { id: number; name: string }

export interface SplitNoticeDeps {
  repos: {
    runRepo: RunLister; vrRunRepo: RunLister; ibRunRepo: RunLister; ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
    notificationRepo: BroadcastDeps<null>['notificationRepo']
  }
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: Lang
}

// The split recorder's `onRecorded`: one system notice per recorded split, naming the active and paused runs on the
// ticker. An Infinite Buying run assumes the split unless it already has an answer for that day; mean-reversion and VR
// runs have no split handling, so the owner is pointed at their books. Never rejects.
export function makeSplitNotice(deps: SplitNoticeDeps): (split: NewPriceSplit, replacedOwner: boolean) => Promise<void> {
  const { repos } = deps

  /** The IB runs by their answer for the split day. A run whose corrections cannot be read is listed as assuming. */
  async function ibGroups(runs: Run[], split: NewPriceSplit): Promise<Pick<SplitRecordedView, 'ib' | 'ibAnswered' | 'ibMismatch'>> {
    const groups: Pick<SplitRecordedView, 'ib' | 'ibAnswered' | 'ibMismatch'> = { ib: [], ibAnswered: [], ibMismatch: [] }
    const answers = await Promise.all(runs.map(async (run) => {
      try {
        return splitAnswerOn(await repos.ibCorrectionRepo.listForRun(run.id), split.effectiveOn)
      } catch (e) {
        console.error('split notice: the corrections of an IB run could not be read:', run.id, normTicker(split.ticker), split.effectiveOn, String(e))
        return null
      }
    }))
    runs.forEach((run, i) => {
      const answer = answers[i] ?? null
      const ratio = differingRatio(answer, split)
      if (answer === null) groups.ib.push(run)
      else if (ratio !== null) groups.ibMismatch.push({ ...run, ...ratio })
      else groups.ibAnswered.push(run)
    })
    return groups
  }

  return async (split, replacedOwner) => {
    const ticker = normTicker(split.ticker)
    const head = { ticker, effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, replacedOwner }
    const onTicker = (runs: RunLine[]): Run[] =>
      runs
        .filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === ticker)
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ id: r.id, name: r.name }))

    let text: string
    try {
      const [mr, vr, ib] = await Promise.all([repos.runRepo.list(), repos.vrRunRepo.list(), repos.ibRunRepo.list()])
      const view: SplitRecordedView = { ...head, ...(await ibGroups(onTicker(ib), split)), other: [...onTicker(mr), ...onTicker(vr)], nearOwnerSplit: null }
      text = renderSplitRecorded(view, deps.lang)
    } catch (e) {
      // The split is recorded and the prices are refreshed either way: say that much.
      console.error('split notice: the runs could not be listed:', ticker, split.effectiveOn, String(e))
      text = renderSplitRecordedHead(head, deps.lang)
    }
    await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo },
      null, text, { kind: 'price-split' },
    )
  }
}
