import type { ISODate } from '@st/core'
import type { PriceOfToday } from '@st/market-data'
import type { LangSource } from '@st/telegram/i18n'
import type { DayDeps } from '../pipeline/day'
import type { IbCancelLogged } from './ib/cancel-day'
import type { IbRepos } from './ib/repo-types'
import type { DayRepoSurface, RepoSurface } from './repo-types'
import type { SplitEventRow } from './run-split-types'
import type { OpenSplitRepos, SplitPauseRun } from './split-open'
import type { VrRepos } from './vr/repo-types'

/** What the split pause reads and writes, of every strategy: both the HTTP routes' repositories and the day jobs' satisfy it. */
export type SplitPauseRepos = OpenSplitRepos & Pick<DayRepoSurface,
  | 'runRepo' | 'fillRepo' | 'orderRepo' | 'pendingRepo' | 'ledgerRepo' | 'notificationRepo' | 'captureChoiceRepo'
  | 'runSplitRepo' | 'splitEventRepo' | 'priceSplitRepo' | 'priceSplitPendingRepo' | 'priceHistoryRepo' | 'priceBarRepo' | 'splitCalendarRepo' | 'settingsRepo'
  | keyof VrRepos | keyof IbRepos>
  // without `saveStateWithOrders`, which the routes' bucket repository lacks
  & Pick<RepoSurface, 'bucketRepo'>

export interface SplitPauseDeps {
  repos: SplitPauseRepos; allowedChatIds: string[]; lang: LangSource; today: () => ISODate; now?: () => Date
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  fetchPriceOfToday?: (ticker: string, date: ISODate) => Promise<PriceOfToday | null>
}

export const pauseDepsOf = (deps: DayDeps): SplitPauseDeps => ({
  repos: deps.repos, allowedChatIds: deps.allowedChatIds, lang: deps.digestLang, today: deps.today, now: deps.now, send: deps.send,
  fetchPriceOfToday: deps.fetchPriceOfToday,
})

export type TellWhat = 'pause' | 'gone' | 'recorded'
/** Sends the message of a run's event. `ratioWas`: the ratio he was told before, when the event has another one now. */
export type TellSplit = (
  deps: SplitPauseDeps, run: SplitPauseRun, event: SplitEventRow, what: TellWhat, cancelled: IbCancelLogged | null,
  ratioWas?: { numerator: number; denominator: number } | null,
) => Promise<void>
