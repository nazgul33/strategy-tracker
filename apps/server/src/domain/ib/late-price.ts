import type { ISODate } from '@st/core'
import { t } from '@st/telegram/i18n'
import type { NotificationRepo } from '../repo-types'
import type { IbCorrectionRow, IbRunRow } from './repo-types'
import { splitAnswerOn } from './splits'

/** The jobs' type of the notices has `insert` only; the stored repository answers `listForRun` too. */
export type LateNotices = Pick<NotificationRepo, 'insert'> & Partial<Pick<NotificationRepo, 'listForRun'>>

/** The price that did not fit the split the run counts, and the one its list came on. */
export interface IbLatePrice { before: bigint; after: bigint }

/** `told`: the Resume answered `blocked` for it (a message of the passes is found in the run's notices). `listed`: the list that said it. */
interface Mark { day: ISODate; before: bigint; told: boolean; listed?: IbLatePrice }

// In memory: after a restart the next look finds the price that blocks still stored, and marks it again.
const marks = new WeakMap<object, Map<number, Mark>>()

const markOf = (repos: object, runId: number, day: ISODate): Mark | undefined => {
  const mark = marks.get(repos)?.get(runId)
  return mark?.day === day ? mark : undefined
}

/** The day's price blocks the run (`price-old-terms`) and is about to be asked for again. */
export function noteBlockedPrice(repos: object, runId: number, day: ISODate, before: bigint): void {
  const byRun = marks.get(repos) ?? new Map<number, Mark>()
  marks.set(repos, byRun)
  byRun.set(runId, { day, before, told: markOf(repos, runId, day)?.told ?? false })
}

export function noteAnsweredBlocked(repos: object, runId: number, day: ISODate): void {
  const mark = markOf(repos, runId, day)
  if (mark) mark.told = true
}

/** Whether the run got `ib-no-orders-old-price` for the day: a notice of it starts as that text does, up to the price. */
async function gotNoOrders(repos: { notificationRepo: LateNotices }, run: IbRunRow, day: ISODate): Promise<boolean> {
  const heads = (['en', 'ko'] as const).map((lang) => t('ib-no-orders-old-price', lang, { name: run.name, ticker: run.ticker, date: day, before: '', after: '\u0000' }).split('\u0000')[0]!)
  return ((await repos.notificationRepo.listForRun?.(run.id)) ?? []).some((n) => heads.some((head) => n.text.startsWith(head)))
}

/** What the list about to be fixed on `price` is to say of why it comes late; undefined for an ordinary list. */
export async function latePrice(
  repos: { notificationRepo: LateNotices }, run: IbRunRow, day: ISODate, price: bigint, corrections: readonly IbCorrectionRow[],
): Promise<IbLatePrice | undefined> {
  const mark = markOf(repos, run.id, day)
  if (!mark || mark.listed || mark.before === price || splitAnswerOn(corrections, day)?.kind === 'none') return undefined
  return mark.told || (await gotNoOrders(repos, run, day)) ? { before: mark.before, after: price } : undefined
}

/** A list of the day was fixed, saying `late` or not: one that did not ends the matter. */
export function noteListFixed(repos: object, runId: number, late: IbLatePrice | undefined): void {
  const mark = marks.get(repos)?.get(runId)
  if (mark && late) mark.listed = late
  else marks.get(repos)?.delete(runId)
}

/** What the day's list said of why it came late, for a resend of it and for the run page. */
export const listedLate = (repos: object, runId: number, day: ISODate): IbLatePrice | undefined => markOf(repos, runId, day)?.listed
