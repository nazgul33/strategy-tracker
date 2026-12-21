import { dayInfo } from '@st/calendar'
import type { DayDeps } from './day'

/** The account runs' close sweep: `off` without the broker deps, `closed` on a day the market is shut, else the sweep's summary. Never fires an order. */
export async function runBrokerSweep(deps: DayDeps, slot: 'close' | 'evening'): Promise<string> {
  if (!deps.broker) return 'off'
  if (!dayInfo(deps.today()).open) return 'closed'
  return deps.broker.sweep(slot)
}
