/**
 * The shared parts of the reverse-threshold story (`e2e-ib-reverse.ts` and `e2e-ib-reverse-more.ts`): the story's days and the helpers that save,
 * check and read the run's threshold. They live here so that the two files do not import each other.
 */
import { nextTradingDay, type ISODate } from '../packages/calendar/src/index'
import { jsonOf } from './e2e-ctx'
import { S } from './e2e-ib-candles-kit'
import type { IbKit } from './e2e-ib-kit'

export const RV = 'IBRV'
export const RV_NAME = 'E2E IB reverse'
export const days: ISODate[] = [nextTradingDay(S(13))]
while (days.length < 5) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 5; day 5 is only a date a change is dated). */
export const R = (n: number): ISODate => days[n - 1]!

/** The whole proposed save: the run's settings and fee rate with the threshold given (null: empty), and what else the caller adds. */
export async function saveBody(k: IbKit, tenths: number | null, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const { run } = await k.detail()
  return { ...run.settings, costPpm: run.costPpm, reverseAboveTenths: tenths, ...extra }
}
export const check = async (k: IbKit, tenths: number | null) => jsonOf(await k.send('POST', `/ib/runs/${k.state.id}/settings/check`, await saveBody(k, tenths)))
export const save = async (k: IbKit, tenths: number | null, reverseFrom?: 'now' | 'next') =>
  k.send('POST', `/ib/runs/${k.state.id}/settings`, await saveBody(k, tenths, reverseFrom === undefined ? {} : { reverseFrom }))

/** The change rows of the run's cycle `seq` (1 unless given) as [day, tenths]. */
export async function changes(k: IbKit, seq = 1): Promise<[ISODate, number | null][]> {
  const cycle = ((await k.get(`/ib/runs/${k.state.id}/cycles`)) as { id: number; seq: number }[]).find((x) => x.seq === seq)!
  const rows = await k.repos.ibReverseChangeRepo.listForRun(k.state.id)
  return rows.filter((r) => r.cycleId === cycle.id).map((r) => [r.effectiveOn, r.reverseAboveTenths])
}

/** What an action sent: the messages (the routes' and the job's) and the log rows written since the mark. */
export async function mark(k: IbKit) {
  const web = k.httpSent.length
  const texts = k.texts().length
  const rows = (await k.log()).length
  return async () => ({ msgs: [...k.httpSent.slice(web), ...k.texts().slice(texts)], rows: (await k.log()).length - rows })
}

export const takeBack = (k: IbKit, day: ISODate) => k.send('DELETE', `/ib/runs/${k.state.id}/reverse-changes/${day}`)
