import { langOf, type LangSource } from '@st/telegram/i18n'
import { renderIbSplitMerged, renderIbSplitMergeAsk } from '@st/telegram/splits'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbSplitDeps } from '../domain/ib/split-others'
import { autoMergeSplit } from '../domain/ib/split-merge-run'
import type { NewPriceSplit } from '../domain/repo-types'
import { normTicker } from '../domain/ticker'
import type { RecordedContext } from '../market/splits'
import { broadcastNotice, type BroadcastDeps } from './broadcast'

export interface IbSplitMergeDeps {
  repos: IbSplitDeps['repos'] & { notificationRepo: BroadcastDeps<null>['notificationRepo'] }
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: LangSource
  today: () => string
  now?: () => Date
}

/**
 * The split recorder's first step after a provider's record (`onRecorded`, before the notice, so that the notice no longer points at an
 * owner's row that was merged): for a record that did not replace an owner's split of the same day, merges the owner's split `near` it
 * by itself or, when it cannot, tells the owner that the two splits count until he decides on a run's page (`autoMergeSplit`). One
 * message, kind `ib-split-merge`, through `broadcastNotice`; nothing when no owner's split pairs with the record. It takes the locks of
 * every IB run on the ticker (`withTickerLocks`): it must never be called while a run lock is held, and no path that holds one records
 * a provider's split today (the 04:30 pass and the "Try fetching the current price" route ask the provider for splits before they take
 * a lock). Never rejects.
 */
export function makeIbSplitMerge(deps: IbSplitMergeDeps): (split: NewPriceSplit, ctx: RecordedContext) => Promise<void> {
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
  return async (split, ctx) => {
    if (ctx.replacedOwner) return
    const ticker = normTicker(split.ticker)
    try {
      const { outcome, pair } = await autoMergeSplit({ repos: deps.repos, now: nyNowOf(deps) }, split)
      if (pair === null || outcome === 'none') return
      const view = { ticker, num: pair.ratioNum, den: pair.ratioDen, ownerOn: pair.ownerOn, providerOn: pair.providerOn }
      const lang = langOf(deps.lang)
      const text = outcome === 'merged' ? renderIbSplitMerged(view, lang) : renderIbSplitMergeAsk(view, lang)
      await broadcastNotice(notify, null, text, { kind: 'ib-split-merge', label: '[ib-split-merge] notice failed:', extra: { ticker, ownerOn: pair.ownerOn, providerOn: pair.providerOn } })
    } catch (e) {
      console.error('[ib-split-merge] merge failed:', ticker, split.effectiveOn, String(e))
    }
  }
}
