import { T } from './broker-domain-fakes'
import { NO_READS } from '../src/domain/broker/read-outage'
import { run, sweepSetup } from './broker-sweep-fixture'

export const THURSDAY_CLOSE = T('2026-12-17T21:20:00Z')
export const EVENING = T('2026-12-19T01:10:00Z') // Friday 20:10 New York
export const MONDAY_CLOSE = T('2026-12-21T21:20:00Z')
export const MONDAY_EVENING = T('2026-12-22T01:10:00Z')

export const MAIN = 'Main US · Meritz · ****7801'
export const KEEPS = 'Fills of run #1 SOXL are not arriving. The app keeps trying.'
export const LOGIN = `${MAIN} cannot be read: login refused. Fills of run #1 SOXL are not arriving. Check the app key and secret under Settings > Accounts.`
export const NEVER = `${MAIN} cannot be read: Meritz does not answer. ${KEEPS}`
export const WAITS = 'Run #1 SOXL: 1 Meritz fill waits in Pending'

export type Setup = Awaited<ReturnType<typeof sweepSetup>>
export const soxlRun = (over = {}) => run(1, 'SOXL', 'value-rebalancing', over)
/** A run made on the day of `SWEEP`: with no good read stored there are no days before it to name. */
export const todaysRun = () => soxlRun({ createdAt: T('2026-12-18T15:00:00Z') })
export const texts = (s: Setup) => s.sent.map((m) => m.text)
export const lastReadWas = (s: Setup, at: number) => s.readRepo.rows.set(1, { ...NO_READS, lastReadAt: at, lastTriedAt: at })
export const gapText = (from: string, to: string) =>
  `${MAIN}: orders from ${from} to ${to} may be missing, they are too old to be read now. Compare the fills of run #1 SOXL on those days with Meritz and enter by hand what is missing.`
export const readAt = async (s: Setup, at: number, reason: 'close' | 'evening' | 'startup') => { s.at(at); await s.sweeps.sweep(reason) }
