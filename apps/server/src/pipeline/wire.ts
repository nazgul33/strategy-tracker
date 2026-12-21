import { Cron } from 'croner'
import { runBarRemoval } from './bar-removal'
import { runBrokerSweep } from './broker-sweep'
import type { DayDeps } from './day'
import { runEveningCloses } from './evening-closes'
import { runDecemberNudge, runMorningPipeline, runReminder } from './day'
import { runIbMorning, type IbMorningResult } from './ib-day'
import { ibMorningLine, runIbSlot } from './ib-startup'
import { runPriceBars } from './price-bars'
import { runSplitCalendar } from './split-calendar'
import { sweepSplits } from './split-sweep'

const sentLine = (what: string, failed: number) =>
  failed === 0 ? `${what} sent` : `${what} sent with ${failed} failure(s)`

/** `refreshSettings` runs at the start of every job, so that a setting saved by hand in the table or by another process applies to the job (it never rejects: `LiveSettings.refresh`). */
export function startJobs(deps: DayDeps, log?: (msg: string) => void, refreshSettings?: () => Promise<void>): Cron[] {
  const jobs: Cron[] = []
  const cron = (pattern: string, run: () => Promise<void>): Cron => new Cron(pattern, { timezone: 'America/New_York' }, async () => {
    try {
      await refreshSettings?.()
    } catch (e) {
      log?.(`settings refresh error: ${String(e)}`)
    }
    await run()
  })

  const morning = cron('30 7 * * 1-5', async () => {
    try {
      const res = await runMorningPipeline(deps)
      log?.(`morning pipeline: ${res}`)
    } catch (e) {
      log?.(`morning pipeline error: ${String(e)}`)
    }
  })
  jobs.push(morning)

  const reminder = cron('5 16 * * 1-5', async () => {
    try {
      const { failed } = await runReminder(deps)
      log?.(sentLine('reminder', failed))
    } catch (e) {
      log?.(`reminder error: ${String(e)}`)
    }
  })
  jobs.push(reminder)

  const evening = cron('0 17-19 * * 1-5', async () => {
    try {
      const res = await runEveningCloses(deps)
      log?.(typeof res === 'string' ? `evening closes: ${res}` : `evening closes: ${res.stored} stored, ${res.behind} behind`)
    } catch (e) {
      log?.(`evening closes error: ${String(e)}`)
    }
  })
  jobs.push(evening)

  const ibMorning = (pattern: string, run: () => Promise<IbMorningResult>) => cron(pattern, async () => {
    try {
      log?.(`ib morning: ${ibMorningLine(await run())}`)
    } catch (e) {
      log?.(`ib morning error: ${String(e)}`)
    }
  })
  // 04:30, 05:00 and 06:00 are `early` passes; the slots from 07:00 to 14:30 (`retry`) and 15:00 (`final`) take their kind from the clock and the day's cutoff
  jobs.push(
    ibMorning('30 4 * * 1-5', () => runIbMorning(deps, { kind: 'early' })), ibMorning('0 5,6 * * 1-5', () => runIbMorning(deps, { kind: 'early' })),
    ibMorning('0,30 7-14 * * 1-5', () => runIbSlot(deps)), ibMorning('0 15 * * 1-5', () => runIbSlot(deps)),
  )

  // minutes 3 and 33 of every hour from 04:33 through 21:03: 34 runs, clear of the jobs above (hour, :30, 16:05)
  const priceBars = (pattern: string) => cron(pattern, async () => {
    try {
      const res = await runPriceBars(deps)
      log?.(typeof res === 'string' ? `price bars: ${res}` : `price bars: ${res.tickers} tickers, ${res.stored} stored, ${res.held} held, ${res.failed} failed, ${res.backfilled} backfilled`)
    } catch (e) {
      log?.(`price bars error: ${String(e)}`)
    }
  })
  jobs.push(priceBars('33 4 * * 1-5'), priceBars('3,33 5-19 * * 1-5'), priceBars('3,33 20 * * 1-5'), priceBars('3 21 * * 1-5'))

  // every day (the list moves on weekends too), at :15 of 04:00, 12:00 and 20:00: before the 04:30 job and clear of the candle runs
  const splitCalendar = cron('15 4,12,20 * * *', async () => {
    try {
      const res = await runSplitCalendar(deps)
      log?.(typeof res === 'string' ? `split calendar: ${res}` : `split calendar: ${res.rows} rows, ${res.announced} told`)
    } catch (e) {
      log?.(`split calendar error: ${String(e)}`)
    }
  })
  jobs.push(splitCalendar)

  // every day at 09:45: clear of the candle runs (minutes 3 and 33), the calendar reads (:15) and the jobs on the hour and at :30
  const barRemoval = cron('45 9 * * *', async () => {
    try {
      const res = await runBarRemoval(deps)
      log?.(typeof res === 'string' ? `bar removal: ${res}` : `bar removal: ${res.inUse} in use, ${res.told} told, ${res.removed} removed`)
    } catch (e) {
      log?.(`bar removal error: ${String(e)}`)
    }
  })
  jobs.push(barRemoval)

  // every day at 10:45: the removal check's :45 an hour later, clear of the candle runs (minutes 3 and 33) and the calendar reads (:15)
  const splitSweep = cron('45 10 * * *', async () => {
    try {
      const res = await sweepSplits(deps)
      log?.(typeof res === 'string' ? `split sweep: ${res}` : `split sweep: ${res.tickers} tickers, ${res.recorded} recorded, ${res.pending} pending, ${res.failed} failed`)
    } catch (e) {
      log?.(`split sweep error: ${String(e)}`)
    }
  })
  jobs.push(splitSweep)

  const nudge = cron('0 8 1 12 *', async () => {
    try {
      const { failed, covered } = await runDecemberNudge(deps)
      log?.(covered !== null ? `december nudge: calendar covers ${covered}` : sentLine('december nudge', failed))
    } catch (e) {
      log?.(`december nudge error: ${String(e)}`)
    }
  })
  jobs.push(nudge)

  // weekdays at 16:20 (the close sweep) and 20:10 (the evening one): clear of the candle runs (minutes 3 and 33), the reminder (16:05) and the calendar reads (:15)
  const brokerSweep = (pattern: string, slot: 'close' | 'evening') => cron(pattern, async () => {
    try {
      log?.(`broker sweep ${slot}: ${await runBrokerSweep(deps, slot)}`)
    } catch (e) {
      log?.(`broker sweep ${slot} error: ${String(e)}`)
    }
  })
  jobs.push(brokerSweep('20 16 * * 1-5', 'close'), brokerSweep('10 20 * * 1-5', 'evening'))

  return jobs
}
