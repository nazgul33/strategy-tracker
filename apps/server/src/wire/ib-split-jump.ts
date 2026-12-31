import { renderIbSplitHold } from '@st/telegram/ib'
import { normTicker } from '../domain/ticker'
import { etTime } from '../domain/ny-time'
import { expectedSplitFor } from '../domain/ib/expected-split'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import { readLocked } from '../domain/ib/runs'
import { splitBlockFor, type IbSplitBlock } from '../domain/ib/split-block'
import { pauseForJump } from '../domain/ib/split-hold'
import { withRunLock } from '../domain/run-lock'
import { broadcastNotice } from './broadcast'
import { sendHoldMessage } from './ib-day-cancel'
import type { PriceEnv } from './ib-price-today'

type JumpBlock = Extract<IbSplitBlock, { kind: 'jump' }>

/**
 * Holds each active run of `runs` on the ticker whose plan is blocked by a pre-market jump (decision 5): the day's stored reference (a
 * price of today, pre-market or regular) is in a split band against the morning's last close and the run holds shares. The merge and books blocks come first
 * (`splitBlockFor`) and a calendar entry that blocks the plan comes before the jump, so a run blocked by either is not held. Under the run
 * lock the run is read and judged; outside it `pauseForJump` pauses it with the evidence and one message goes out (kind `ib-split`),
 * which says to cancel the orders sent today when there are some; that message is then the day's cancel message (`sendHoldMessage`).
 * Answers the ids held. Never throws; a run that goes wrong is logged and the others go on.
 */
export async function holdSplitJumps(env: PriceEnv, ticker: string, runs: readonly IbRunRow[]): Promise<number[]> {
  const held: number[] = []
  try {
    const now = nyNowOf(env)
    for (const listed of runs.filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(ticker))) {
      try {
        const block = await jumpOf(env, listed, now)
        if (block === null) continue
        const paused = await pauseForJump(env.repos, listed.id, now.today, block)
        if (paused === null) continue
        held.push(listed.id)
        await sendHoldMessage(env.repos.ibDayLogRepo, paused.logged, env.notify.allowedChatIds.length, async () => {
          const sentAt = await fixedTime(env, listed.id, now.today)
          const res = await broadcastNotice(env.notify, listed.id, renderIbSplitHold({ ...paused.view, sentAt }, env.lang), { kind: 'ib-split' })
          return { res, saysCancel: sentAt !== null }
        })
      } catch (e) {
        console.error('[ib-split-jump] run failed:', { runId: listed.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-split-jump] ticker failed:', ticker, String(e))
  }
  return held
}

/** The jump block of the run's plan as it stands now, or null: judged under the run lock, the calendar read only for a jump. */
function jumpOf(env: PriceEnv, listed: IbRunRow, now: ReturnType<typeof nyNowOf>): Promise<JumpBlock | null> {
  return withRunLock(listed.id, async () => {
    const run = await env.repos.ibRunRepo.get(listed.id)
    if (!run || run.status !== 'active') return null
    const read = await readLocked(run, { repos: env.repos, now })
    const ref = await env.repos.ibRefPriceRepo.get(read.parts.run.ticker, read.target)
    const block = splitBlockFor(read.parts, ref, read.morning, read.target, now.today)
    if (block?.kind !== 'jump') return null
    return (await expectedSplitFor(read.parts, env.repos, read.target)) === null ? block : null
  })
}

/** The New York time (HH:MM) of the newest part fixed for today, or null when none is. */
async function fixedTime(env: PriceEnv, runId: number, today: string): Promise<string | null> {
  const rows = await env.repos.ibDayPlanRepo.forDates(runId, [today])
  return rows.length === 0 ? null : etTime(new Date(Math.max(...rows.map((r) => r.fixedAt)) * 1000))
}
