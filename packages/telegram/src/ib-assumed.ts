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

/** No outcome there is reaches this: an outcome added later fails to compile at the call until it is given its place. */
function unknownOutcome(outcome: never): never {
  throw new Error(`unknown assumed outcome: ${String(outcome)}`)
}

interface ListedRow { group: number; line: string }

/**
 * A row's line and the place of its group in the day's block (filled, uncertain, not placed, booked); null for a row that did not
 * fill, which is only counted.
 */
function listedRow(r: IbAssumedRowLine, high: bigint | null, lang: Lang): ListedRow | null {
  const order = { side: t(`ib-side-${r.side}`, lang), type: t(`ib-type-${r.type}`, lang), shares: r.shares, kind: word('ib-kind', r.kind, lang), price: priced(r.price) }
  switch (r.outcome) {
    case 'filled': return { group: 0, line: t(r.price === null ? 'ib-assumed-filled-market' : 'ib-assumed-filled', lang, { ...order, fillPrice: priced(r.fillPrice) }) }
    case 'uncertain': return { group: 1, line: high === null ? t('ib-assumed-uncertain-nohigh', lang, order) : t('ib-assumed-uncertain', lang, { ...order, high: px(high) }) }
    case 'not-placed': return { group: 2, line: t('ib-assumed-not-placed', lang, order) }
    case 'booked': return { group: 3, line: t('ib-assumed-booked', lang, order) }
    case 'not-filled': return null
    default: return unknownOutcome(r.outcome)
  }
}

/**
 * A flagged day is its flag line alone. Any other day: the day line, a line per listed row, group by group and in the order sent within
 * a group, then the count of the rows that did not fill. The count is left out when no row is listed: the day line then says it all,
 * and there is nothing for those orders to be "other" than.
 */
function dayLines(d: IbAssumedDayLine, lang: Lang): string[] {
  if (d.flag !== null) return [t(`ib-assumed-flag-${d.flag}`, lang, { date: d.date })]
  const rows = d.rows.map((r) => listedRow(r, d.high, lang))
  const listed = rows.filter((r): r is ListedRow => r !== null).sort((a, b) => a.group - b.group)
  const notFilled = rows.length - listed.length
  const head = listed.some((r) => r.group === 0) ? 'ib-assumed-day' : 'ib-assumed-day-none'
  const rest = listed.length === 0 || notFilled === 0 ? [] : [notFilled === 1 ? t('ib-assumed-not-filled-one', lang) : t('ib-assumed-not-filled', lang, { n: notFilled })]
  return [t(head, lang, { date: d.date, close: priced(d.close) }), ...listed.map((r) => r.line), ...rest]
}

/** How many assumed days a message explains in full: the newest ones. The log row and the web keep every day. */
export const IB_ASSUMED_SHOWN = 5

/** One line for the days that are left out: how many, and the oldest and the newest of them. */
function olderDaysLine(older: readonly IbAssumedDayLine[], lang: Lang): string {
  const first = older[0]!.date
  return older.length === 1
    ? t('ib-assumed-older-one', lang, { from: first })
    : t('ib-assumed-older', lang, { n: older.length, from: first, to: older[older.length - 1]!.date })
}

/**
 * The newest `IB_ASSUMED_SHOWN` assumed days as one block each in the order given (oldest first), after one line for the older days when
 * there are any, then once how to settle them; nothing without a day.
 * A day's block is an array of its lines, which a message keeps together; the other lines stand on their own.
 * The closing line names the button only when the message has one, which is decided over every day, shown or not (`ibAssumedThrough`).
 * `waiting`: the run has no orders today, so the line does not speak of them.
 */
export function assumedDayBlocks(days: IbAssumedDayLine[], lang: Lang, waiting = false): (string | string[])[] {
  if (days.length === 0) return []
  const how = `ib-assumed-days-how${waiting ? '-waiting' : ''}${ibAssumedThrough(days) === null ? '-nobutton' : ''}`
  const older = days.slice(0, Math.max(0, days.length - IB_ASSUMED_SHOWN))
  const shown = days.slice(older.length)
  return [...(older.length > 0 ? [olderDaysLine(older, lang)] : []), ...shown.map((d) => dayLines(d, lang)), t(how, lang)]
}
