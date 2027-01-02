/**
 * Shared plumbing of the split calendar's Infinite Buying stories (IBSX and IBSY in e2e-split-calendar-ib.ts, IBSZ in e2e-split-calendar-ibsz.ts):
 * the days, the fake provider's tables, one pass of the 04:30 job family and the reads of its log.
 */
import { nextTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import type { getRepos } from '../apps/server/src/db/repos'
import type { IbKit } from './e2e-ib-kit'

export type Day3 = [ISODate, ISODate, ISODate]
export type Real = ReturnType<typeof getRepos>
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
export const days = (first: ISODate, n: number): ISODate[] => {
  const out = [first]
  while (out.length < n) out.push(nextTradingDay(out.at(-1)!))
  return out
}
/** A table of the fake provider: `first` is the day before the story's first day. */
export const table = (first: ISODate, values: string[]): Record<string, string> => Object.fromEntries(days(first, values.length).map((d, n) => [d, values[n]!]))

/** Closes the runs of the stories before this one, so that the 04:30 job serves the run of this story alone. */
export async function closeOthers(k: IbKit): Promise<void> {
  for (const r of ((await k.get('/ib/runs')) as any[]).filter((x) => x.status !== 'closed')) {
    k.c.ok((await k.send('PATCH', `/ib/runs/${r.id}`, { status: 'closed' })).status === 200, `the earlier run #${r.id} is closed before this story`)
  }
}

/** One pass of the 04:30 job family at `hhmm`: its counts and the new messages about the ticker. */
export async function pass(k: IbKit, day: ISODate, hhmm: string, last = false) {
  k.clock(day, hhmm)
  const before = k.texts().length
  const counts: any = await k.job(day, last)
  return { counts, msgs: k.texts().slice(before) }
}

/** The first line of a split's pause message. */
export const pauseHead = (id: number, name: string, ticker: string, date: ISODate, num: number, den: number): string =>
  t('split-pause-head', 'en', { ticker, ratio: t('split-pause-ratio', 'en', { num, den }), day: date, id, name })
/** The message of a run paused on the day of a calendar entry, before any orders of the day: nothing to cancel, and how to answer. */
export const duePause = (id: number, name: string, ticker: string, date: ISODate, num: number, den: number): string =>
  [pauseHead(id, name, ticker, date, num, den), t('split-pause-ib-enter', 'en')].join('\n')
/** IB's own line of a paused run with one assumed day to settle, which a morning pass sends once. */
export const pausedLine = (name: string, ticker: string): string => t('ib-paused-day-one', 'en', { name, ticker })
/** The calendar read of `day` at 04:15: the messages about the ticker it sent. */
export async function read(k: IbKit, day: ISODate, deps: Parameters<IbKit['calendar']>[1], hhmm?: string) {
  const before = k.texts().length
  const result = await k.calendar(day, deps, hhmm)
  return { result, msgs: k.texts().slice(before) }
}
/** What a paused run is told once the split it waits for is gone from the calendar. */
export const gonePause = (id: number, name: string, ticker: string): string =>
  [t('split-pause-head-plain', 'en', { id, name }), t('split-pause-gone', 'en', { ticker })].join('\n')

export const head = (name: string, ticker: string, date: ISODate): string => t('ib-orders-head', 'en', { name, ticker, date, cycle: 1 })
export const dayRows = async (k: IbKit, day: ISODate): Promise<string[]> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind).sort()
