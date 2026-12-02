import { normTicker } from '../db/repos-bars'
import { barUseStep, tickersInUse } from '../domain/bar-use'
import { tellBarRemoval } from '../wire/bar-removal-notice'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'

export type BarRemovalResult = 'off' | 'failed' | { inUse: number; told: number; removed: number }

/**
 * The daily check of the stored candles: a ticker in use today (a live run, the owner's list, an IB run with days to settle or waiting
 * rows) is stamped with today; one never stamped starts its count today; the ones idle for 53 days are told, in one message a check, that
 * they will be removed (the message names the day, at least 7 days ahead; the telling is kept only when a copy of it was recorded) and one told 7 days ago and idle for 60
 * is removed with its candles. Stored daily prices, recorded splits and calendar entries are never touched. When the run lists, the IB
 * summaries or the settings cannot be read, or the stored list of extra tickers is not a list, nothing is stamped, told or removed: an
 * unread list must not make a ticker in use look idle. Before a removal what is in use is read again (a ticker in use now is stamped
 * instead; a read that throws skips that removal until the next check) and the repository deletes only while the row's use dates are
 * still the ones read. A ticker that goes wrong is logged and the others go on. Never throws.
 */
export async function runBarRemoval(deps: DayDeps): Promise<BarRemovalResult> {
  const priceBars = deps.priceBars
  if (!priceBars) return 'off'
  let inUse: Set<string>
  try {
    inUse = await tickersInUse(deps)
  } catch (e) {
    console.error('[price-bars] removal check failed:', String(e))
    return 'failed'
  }
  let told = 0
  let removed = 0
  // the tickers to tell, by the day they are removed: one message a day (the day is today + 7 in practice, so one group)
  const toTell = new Map<string, string[]>()
  try {
    const { today } = nyNow(deps)
    for (const row of await priceBars.repo.status()) {
      try {
        let step = barUseStep(row, inUse.has(normTicker(row.ticker)), today)
        if (step.do === 'remove') {
          // a run or a list entry may have come since the first read: look again before anything is deleted
          let now: Set<string>
          try {
            now = await tickersInUse(deps)
          } catch (e) {
            console.error('[price-bars] removal check could not read what is in use again for', row.ticker, String(e))
            continue
          }
          if (now.has(normTicker(row.ticker))) step = { do: 'in-use' }
        }
        switch (step.do) {
          case 'in-use': await priceBars.repo.tickers.setUse(row.ticker, { usedOn: today, removalToldOn: null }); break
          case 'start': await priceBars.repo.tickers.setUse(row.ticker, { usedOn: today }); break
          case 'tell': toTell.set(step.removeOn, [...(toTell.get(step.removeOn) ?? []), row.ticker]); break
          case 'remove':
            // only while the row's dates are as read: a simulation that used the ticker since keeps its candles
            if (await priceBars.repo.remove(row.ticker, { simUsedOn: row.simUsedOn, usedOn: row.usedOn, removalToldOn: row.removalToldOn })) {
              console.log(`[price-bars] removed ${row.ticker}: unused since ${step.lastUse}`)
              removed++
            }
            break
          case 'wait': break
        }
      } catch (e) {
        console.error('[price-bars] removal check failed for', row.ticker, String(e))
      }
    }
    for (const [removeOn, tickers] of [...toTell].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!(await tellBarRemoval(deps, { tickers, removeOn }))) continue
      for (const ticker of tickers) {
        try {
          await priceBars.repo.tickers.setUse(ticker, { removalToldOn: today })
          told++
        } catch (e) {
          console.error('[price-bars] removal check could not keep the telling of', ticker, String(e))
        }
      }
    }
  } catch (e) {
    console.error('[price-bars] removal check failed:', String(e))
    return 'failed'
  }
  return { inUse: inUse.size, told, removed }
}
