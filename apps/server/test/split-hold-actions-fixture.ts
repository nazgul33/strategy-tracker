// The button handlers over the in-memory world of `split-tell-fixture.ts`, with hooks that record what is called.
import type { PauseStrategy } from '../src/domain/split-open'
import type { TodayAnswer } from '../src/domain/today-answer'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { TODAY, tellWorld, type Sent } from './split-tell-fixture'

export const LATE: TodayAnswer = { kind: 'none', why: 'after-close' }
export const LATE_TEXT = 'Too late for today\'s orders: the market has closed. The next orders come tomorrow morning.'

export const r = (runId: number, day: string = TODAY) => `sp:r:${runId}:${day}`
export const k = (runId: number, day: string = TODAY) => `sp:k:${runId}:${day}`
export const s = (runId: number, day: string = TODAY) => `sp:s:${runId}:${day}`

export function actionsWorld(today: TodayAnswer = LATE, lang: 'en' | 'ko' = 'en') {
  const x = tellWorld()
  const calls: string[] = []
  const actions = makeSplitHoldActions({
    ...x.deps, lang,
    splitHooks: {
      look: async (ticker) => { calls.push(`look ${ticker}`) },
      sendToday: async (runId) => { calls.push(`sendToday ${runId}`); return today },
    },
  })
  const press = async (data: string): Promise<Sent[]> => {
    const before = x.sent.length
    await actions.onSplitHold('42', data)
    return x.sent.slice(before)
  }
  const reply = async (data: string) => (await press(data)).map((s) => s.text)
  const statusOf = async (id: number) => { const r = await x.runOf(id); return [r.status, r.pauseCause] }
  /** A run that a split of `found` paused, with its open event. */
  const stopped = async (kind: PauseStrategy, found: 'recorded' | 'due' = 'recorded') => {
    const run = await x.run(kind)
    if (found === 'recorded') x.w.recorded()
    else x.w.due()
    await x.open(run.id, { found })
    return run
  }
  /** IB, recorded after his "no split". */
  const denied = async () => {
    const run = await x.run('ib')
    x.w.correction(run.id, 'none', TODAY)
    x.w.recorded()
    await x.open(run.id)
    return run
  }
  return { x, calls, actions, press, reply, statusOf, stopped, denied }
}
