import type { Lang } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import type { IbLoadRepos } from '../domain/ib/load'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbDayLogRepo, IbLogKind, IbRunRepo } from '../domain/ib/repo-types'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import type { NewPriceSplit } from '../domain/repo-types'
import type { BroadcastDeps } from './broadcast'
import { sendChangedOrders } from './ib-orders'

export interface IbAfterSplitDeps {
  repos: IbLoadRepos & { ibRunRepo: Pick<IbRunRepo, 'list'>; ibDayLogRepo: Pick<IbDayLogRepo, 'latestForDate'> } & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: Lang
  today: () => string
  now?: () => Date
}

const ANY_KIND: readonly IbLogKind[] = ['morning', 'resend', 'provisional', 'skipped', 'paused']

/**
 * Why a skipped row was written: the `blocked` of the plan state the row stores (`skippedDay` logs the plan it skipped on, and a plan
 * that is `split-expected` says so there). Null for a state that cannot be read.
 */
function blockedOf(stateJson: string): unknown {
  try {
    return (JSON.parse(stateJson) as { blocked?: unknown } | null)?.blocked ?? null
  } catch {
    return null
  }
}

/**
 * After a split is recorded: every active IB run on its ticker whose newest log row of today is a skipped day written for an expected
 * split, and that has no sent row today, gets its orders through the path that sends changed orders after a settle. That path sends
 * nothing while the plan is still blocked (another entry waits) or provisional, and the plan shows the recorded split as assumed.
 * A run that has been sent since (this one or a resend) is left alone, so a second record sends nothing. Never rejects.
 */
export function makeIbAfterSplit(deps: IbAfterSplitDeps): (split: Pick<NewPriceSplit, 'ticker'>) => Promise<void> {
  const { repos } = deps
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }

  return async (split) => {
    try {
      const now = nyNowOf(deps)
      const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker))
      for (const run of runs) {
        try {
          if (await repos.ibDayLogRepo.latestForDate(run.id, now.today, SENT_KINDS)) continue
          const newest = await repos.ibDayLogRepo.latestForDate(run.id, now.today, ANY_KIND)
          if (newest?.kind !== 'skipped' || blockedOf(newest.stateJson) !== 'split-expected') continue
          await sendChangedOrders(run, deps.lang, { repos, now, notify })
        } catch (e) {
          console.error('ib orders after a recorded split failed:', { runId: run.id }, String(e))
        }
      }
    } catch (e) {
      console.error('ib orders after a recorded split: the runs could not be listed:', normTicker(split.ticker), String(e))
    }
  }
}

/** Runs the steps one after the other; a step that rejects is logged and does not stop the ones after it. */
export function inOrder<A extends unknown[]>(label: string, steps: ((...args: A) => Promise<void>)[]): (...args: A) => Promise<void> {
  return async (...args) => {
    for (const step of steps) {
      try {
        await step(...args)
      } catch (e) {
        console.error(label, String(e))
      }
    }
  }
}
