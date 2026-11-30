import { t, type Lang } from './i18n'
import { px, word } from './ib-words'

export interface IbAssumedSplitLine {
  effectiveOn: string; ratioNum: number; ratioDen: number; source: 'provider' | 'owner'
  sharesBefore: number; avgBefore: bigint | null; shares: number; avg: bigint | null
}
/** A sent order next to what its day's close implies for it; `booked`: a fill the owner booked stands in for the order. */
export interface IbAssumedRowLine {
  side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number
  outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | 'booked'; fillPrice: bigint | null
}
/** An assumed day: its prices, its rows in the order sent, and its flag. A flagged day counts as nothing filled. */
export interface IbAssumedDayLine {
  date: string; close: bigint | null; high: bigint | null; flag: 'misfit' | 'old-cycle' | 'no-close' | 'bad-log' | null
  rows: IbAssumedRowLine[]
}

function assumedSplitLine(s: IbAssumedSplitLine, lang: Lang): string {
  const split = { num: s.ratioNum, den: s.ratioDen, date: s.effectiveOn }
  if (s.avg === null || s.avgBefore === null) return t(s.source === 'owner' ? 'ib-assumed-split-owner-flat' : 'ib-assumed-split-flat', lang, split)
  const books = { shares: s.shares, avg: px(s.avg), sharesBefore: s.sharesBefore, avgBefore: px(s.avgBefore) }
  return t(s.source === 'owner' ? 'ib-assumed-split-owner' : 'ib-assumed-split', lang, { ...split, ...books })
}

/** One line per assumed split, then once how to answer; nothing without one. */
export const assumedSplitLines = (splits: IbAssumedSplitLine[], lang: Lang): string[] =>
  splits.length ? [...splits.map((s) => assumedSplitLine(s, lang)), t('ib-assumed-split-how', lang)] : []

/**
 * The day the "Filled as assumed" button settles through: the newest of the days that has no flag. A day with nothing assumed filled
 * counts. Null when every day is flagged or there is none: the message then has no such button.
 */
export function ibAssumedThrough(days: readonly Pick<IbAssumedDayLine, 'date' | 'flag'>[]): string | null {
  return days.reduce<string | null>((newest, d) => (d.flag === null && (newest === null || d.date > newest) ? d.date : newest), null)
}

// An unflagged day has its close, and every order but a market-on-close one has its price.
const priced = (price: bigint | null): string => (price === null ? '?' : px(price))

/** The outcomes that get a line each, in the order of their groups; the rows that did not fill are only counted. */
const LISTED = ['filled', 'uncertain', 'not-placed', 'booked'] as const

function rowLine(r: IbAssumedRowLine, high: bigint | null, lang: Lang): string {
  const order = { side: t(`ib-side-${r.side}`, lang), type: t(`ib-type-${r.type}`, lang), shares: r.shares, kind: word('ib-kind', r.kind, lang), price: priced(r.price) }
  if (r.outcome === 'filled') return t(r.price === null ? 'ib-assumed-filled-market' : 'ib-assumed-filled', lang, { ...order, fillPrice: priced(r.fillPrice) })
  if (r.outcome === 'uncertain') return high === null ? t('ib-assumed-uncertain-nohigh', lang, order) : t('ib-assumed-uncertain', lang, { ...order, high: px(high) })
  return t(r.outcome === 'booked' ? 'ib-assumed-booked' : 'ib-assumed-not-placed', lang, order)
}

/** A flagged day is its flag line alone. Any other day: the day line, a line per listed row group by group, then the count of the rest. */
function dayLines(d: IbAssumedDayLine, lang: Lang): string[] {
  if (d.flag !== null) return [t(`ib-assumed-flag-${d.flag}`, lang, { date: d.date })]
  const listed = LISTED.flatMap((outcome) => d.rows.filter((r) => r.outcome === outcome))
  const notFilled = d.rows.filter((r) => r.outcome === 'not-filled').length
  const head = d.rows.some((r) => r.outcome === 'filled') ? 'ib-assumed-day' : 'ib-assumed-day-none'
  const rest = notFilled === 0 ? [] : [notFilled === 1 ? t('ib-assumed-not-filled-one', lang) : t('ib-assumed-not-filled', lang, { n: notFilled })]
  return [t(head, lang, { date: d.date, close: priced(d.close) }), ...listed.map((r) => rowLine(r, d.high, lang)), ...rest]
}

/**
 * One block per assumed day in the order given (oldest first), then once how to settle them; nothing without a day.
 * The closing line names the button only when the message has one (`ibAssumedThrough`). `waiting`: the run has no orders today, so the
 * line does not speak of them.
 */
export function assumedDayLines(days: IbAssumedDayLine[], lang: Lang, waiting = false): string[] {
  if (days.length === 0) return []
  const how = `ib-assumed-days-how${waiting ? '-waiting' : ''}${ibAssumedThrough(days) === null ? '-nobutton' : ''}`
  return [...days.flatMap((d) => dayLines(d, lang)), t(how, lang)]
}
