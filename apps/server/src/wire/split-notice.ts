import type { Lang } from '@st/telegram/i18n'
import { renderSplitRecorded, renderSplitRecordedHead } from '@st/telegram/splits'
import { normTicker } from '../db/repos-bars'
import type { NewPriceSplit } from '../domain/repo-types'
import { broadcastNotice, type BroadcastDeps } from './broadcast'

interface RunLine { id: number; name: string; ticker: string; status: string }
interface RunLister { list(): Promise<RunLine[]> }

export interface SplitNoticeDeps {
  repos: { runRepo: RunLister; vrRunRepo: RunLister; ibRunRepo: RunLister; notificationRepo: BroadcastDeps<null>['notificationRepo'] }
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: Lang
}

// The split recorder's `onRecorded`: one system notice per recorded split, naming the active and paused runs on the
// ticker. Infinite Buying runs assume the split; mean-reversion and VR runs have no split handling, so the owner is
// pointed at their books. Never rejects.
export function makeSplitNotice(deps: SplitNoticeDeps): (split: NewPriceSplit, replacedOwner: boolean) => Promise<void> {
  const { repos } = deps
  return async (split, replacedOwner) => {
    const ticker = normTicker(split.ticker)
    const head = { ticker, effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, replacedOwner }
    const onTicker = (runs: RunLine[]) =>
      runs
        .filter((r) => (r.status === 'active' || r.status === 'paused') && normTicker(r.ticker) === ticker)
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ id: r.id, name: r.name }))

    let text: string
    try {
      const [mr, vr, ib] = await Promise.all([repos.runRepo.list(), repos.vrRunRepo.list(), repos.ibRunRepo.list()])
      text = renderSplitRecorded({ ...head, ib: onTicker(ib), other: [...onTicker(mr), ...onTicker(vr)] }, deps.lang)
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
