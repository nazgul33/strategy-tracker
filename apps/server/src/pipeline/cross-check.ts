import type { DayDeps } from './day'

export type CrossCheck = DayDeps['crossCheck']

/**
 * Keeps the newest date's answer when it has a `remoteOpen` (a real answer, agreeing or not), so the 04:30 passes and the 07:30 morning
 * cost one request a trading day together. An answer without one (an error) is not kept and is asked again; a throw passes through; a
 * request still on its way is shared; asking for another date drops the kept answer.
 */
export function crossCheckOncePerDay(check: CrossCheck): CrossCheck {
  let kept: { date: string; answer: ReturnType<CrossCheck> } | null = null
  return (date) => {
    if (kept?.date === date) return kept.answer
    const entry = { date, answer: (async () => check(date))() }
    kept = entry
    const forget = () => { if (kept === entry) kept = null }
    entry.answer.then((a) => { if (a.remoteOpen === undefined) forget() }, forget)
    return entry.answer
  }
}
