import type { ISODate } from '@st/calendar'
import { buildSplitCalendarRefusalKeyboard } from '@st/telegram'
import { langOf, t, type Lang } from '@st/telegram/i18n'
import { randomBytes } from 'node:crypto'
import { simBarTickers } from '../domain/bar-tickers'
import { SPLIT_CALENDAR_REFUSAL, examplesFrom, readRefusal, type ReadJudgement, type RefusalState } from '../domain/split-calendar-refusal'
import { broadcastNotice } from '../wire/broadcast'
import { todayEt } from '../wire/deps'
import { tickerList } from './bar-ticker-list'
import type { DayDeps } from './day'
import { nyNow } from './evening-closes'
import { inQueue, readCalendar } from './split-calendar'

const KIND = 'split-calendar-refusal'
const LABEL = '[split-calendar] notice failed:'

/** The question's token: 12 lower-case hex characters. */
export const newToken = (): string => randomBytes(6).toString('hex')

const sayDay = (since: string): string => todayEt(new Date(since))

async function broadcast(deps: DayDeps, text: string, extra?: Record<string, unknown>) {
  return broadcastNotice(
    { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
    null, extra === undefined ? text : { record: text, send: [text], extra }, { kind: KIND, label: LABEL },
  )
}

/** The question: how many of the listed upcoming splits the list lacks, up to five of them (tracked tickers first) and "and N more". */
async function questionOf(deps: DayDeps, state: RefusalState, today: ISODate, lang: Lang): Promise<string> {
  const calendar = deps.splitCalendar!
  const tracked = (
    await tickerList(deps, calendar.ownerTickers, () => (deps.priceBars ? simBarTickers(deps.priceBars.repo, today) : Promise.resolve([])), 'split-calendar refusal')
  ).tickers.map((x) => x.ticker)
  const shown = examplesFrom(state.keys, tracked)
  const more = state.keys.length - shown.length
  const examples = shown.map((e) => `${e.ticker} ${e.effectiveOn}`).join(', ') + (more > 0 ? ` ${t('calendar-refusal-more', lang, { n: more })}` : '')
  return t('calendar-refusal-question', lang, { missing: state.missing, listed: state.listed, examples })
}

/**
 * Stores the state, then, while no question has reached the owner (`askedAt` null) and he has not answered, sends the question with its two
 * buttons; `askedAt` is stored only when a copy of the question was recorded, so that a question that reached nobody is sent again by the next
 * refused read. A state that cannot be stored sends nothing (its buttons could not be answered). Never throws. Runs inside the read's queue.
 */
export async function refused(deps: DayDeps, state: RefusalState, today: ISODate): Promise<void> {
  const calendar = deps.splitCalendar
  if (!calendar) return
  try {
    await calendar.settings.set(SPLIT_CALENDAR_REFUSAL, JSON.stringify(state))
  } catch (e) {
    console.error('[split-calendar] the refusal state could not be stored:', String(e))
    return
  }
  if (state.askedAt !== null || state.answer !== null) return
  try {
    const lang = langOf(deps.digestLang)
    const keyboard = buildSplitCalendarRefusalKeyboard(state.token, { accept: t('calendar-refusal-accept', lang), keep: t('calendar-refusal-keep', lang) })
    const { recorded } = await broadcast(deps, await questionOf(deps, state, today, lang), { reply_markup: keyboard })
    if (recorded < 1) return
    await calendar.settings.set(SPLIT_CALENDAR_REFUSAL, JSON.stringify({ ...state, askedAt: nyNow(deps).at.toISOString() }))
  } catch (e) {
    console.error('[split-calendar] the refusal question failed:', String(e))
  }
}

async function remove(deps: DayDeps): Promise<void> {
  try {
    await deps.splitCalendar!.settings.set(SPLIT_CALENDAR_REFUSAL, '')
  } catch (e) {
    console.error('[split-calendar] the refusal state could not be removed:', String(e))
  }
}

export type RefusalAnswer = { result: 'accepted'; missing: number } | { result: 'accepted-later' } | { result: 'kept' } | { result: 'stale'; none: boolean }

/**
 * The owner's answer, in the read's queue (it takes its own slot, so it never calls `runSplitCalendar`, which would wait on the slot it holds).
 * No state, or another token: `stale` (`none`: there is no state). Keep: the answer `keep` with its time (a second Keep answers the same).
 * Accept: the answer `accept` is stored first, then one fresh read runs at once, applied in full (`readCalendar` with `pressed`): an applied read
 * answers `accepted` with the count it lacked, any other `accepted-later` (the stored acceptance is applied by the next complete read).
 */
export function answerRefusal(deps: DayDeps, token: string, kind: 'accept' | 'keep'): Promise<RefusalAnswer> {
  return inQueue(async (): Promise<RefusalAnswer> => {
    const calendar = deps.splitCalendar
    const state = calendar ? readRefusal(await calendar.settings.getAll()) : null
    if (!calendar || state === null) return { result: 'stale', none: true }
    if (state.token !== token) return { result: 'stale', none: false }
    if (kind === 'keep' && state.answer === 'keep') return { result: 'kept' }
    await calendar.settings.set(SPLIT_CALENDAR_REFUSAL, JSON.stringify({ ...state, answer: kind, answeredAt: nyNow(deps).at.toISOString() }))
    if (kind === 'keep') return { result: 'kept' }
    const { result, lacked } = await readCalendar(deps, true)
    return typeof result === 'object' ? { result: 'accepted', missing: lacked } : { result: 'accepted-later' }
  })
}

/** Tells the owner once that the splits an ended state held are listed again. Never throws. */
async function tellEnded(deps: DayDeps, ended: RefusalState): Promise<void> {
  try {
    await broadcast(deps, t('calendar-refusal-ended', langOf(deps.digestLang), { date: sayDay(ended.since) }))
  } catch (e) {
    console.error(LABEL, String(e))
  }
}

/**
 * After a read that was applied: an accepted state is removed and, unless a press is waiting for its reply (`pressed`), the owner is told
 * once that the list he accepted is applied; an ended state is removed and its end told (`tellEnded`). Never throws.
 */
export async function applied(deps: DayDeps, j: Extract<ReadJudgement, { kind: 'apply' }>, pressed: boolean): Promise<void> {
  if (j.accepted !== null) {
    await remove(deps)
    if (!pressed) {
      try {
        await broadcast(deps, t('calendar-refusal-applied', langOf(deps.digestLang)))
      } catch (e) {
        console.error(LABEL, String(e))
      }
    }
  }
  if (j.ended !== null) {
    await remove(deps)
    await tellEnded(deps, j.ended)
  }
}
