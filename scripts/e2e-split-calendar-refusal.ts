/**
 * The RFZ story (G11b, step 18 of the operator e2e, called at the end of the CHLT story of e2e-candle-health.ts): the split calendar's refusal
 * of a list that dropped most of its rows, and the owner's answer. The kit's fake list (e2e-split-calendar-kit.ts) is behind the real reader; the
 * tickers are RFZA to RFZL (twelve entries a day apart from 2027-11-11 to 2027-11-23, none on the 16th) and CHLT (on the owner's list, dated the
 * 16th, five trading days after the story ends), over Monday 2027-11-08 and Tuesday 2027-11-09 (EST). The question's buttons are kept from the
 * send the story wraps; the presses go through the bot's `sc:` handler and the web route.
 *   Mon 04:15  13 upcoming rows stored, read time stored, no state
 *   Mon 12:15  the list lacks 8 of them (CHLT among them) and adds RFZN: refused, nothing stored, one question with its two buttons
 *   Mon 20:15  refused again, the token stays, no second question
 *   Keep       pressed: the reply, the board's answer
 *   Tue 04:15  refused, nothing stored, no question;  Tue 08:03  the candle run's message holds the "kept" line, no stale line
 *   Stale      a press and the route with a made-up token change nothing
 *   Accept     one fresh read at once, applied in full (RFZN stored, the 8 one miss more), the state gone, the reply
 *   Tue 12:15  the 8 turn gone, no question; CHLT's announced entry is told as gone once
 */
import { addDays, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { SPLIT_CALENDAR_READ_AT } from '../apps/server/src/domain/split-calendar-read'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import { answerRefusal } from '../apps/server/src/pipeline/split-calendar-refusal'
import { makeSplitCalendarActions } from '../apps/server/src/wire/split-calendar-actions'
import { advance, calendarDeps, goneText, makeList, noRun, type ListRow } from './e2e-split-calendar-kit'
import { etInstant, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const MON: ISODate = '2027-11-08'
const TUE: ISODate = '2027-11-09'
const CHLT_DAY: ISODate = '2027-11-16'
const MADE_UP = '000000000000'
const LOG = '[split-calendar] read refused:'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The twelve RFZ entries, one a day from 2027-11-11 to 2027-11-23 but the 16th (CHLT's), then CHLT's. */
function firstList(): ListRow[] {
  const days: ISODate[] = []
  for (let i = 1; i <= 13; i++) if (addDays('2027-11-10', i) !== CHLT_DAY) days.push(addDays('2027-11-10', i))
  return [...days.map((effectiveOn, i): ListRow => ({ symbol: `RFZ${String.fromCharCode(65 + i)}`, effectiveOn, ratio: '2 : 1' })), { symbol: 'CHLT', effectiveOn: CHLT_DAY, ratio: '2 : 1' }]
}

export async function checkSplitCalendarRefusal(s: Story): Promise<void> {
  const { k, repos, http } = s
  const list = makeList()
  const sent: { text: string; extra?: Record<string, unknown> }[] = []
  const plainSend = k.deps.send
  k.deps.send = async (chat, text, extra) => { sent.push({ text, extra }); await plainSend(chat, text) }
  k.deps.splitCalendar = calendarDeps(repos, list)
  http.answerRefusal = (token, kind) => answerRefusal(k.deps, token, kind)
  const replies: string[] = []
  const press = makeSplitCalendarActions({ answer: (token, kind) => answerRefusal(k.deps, token, kind), send: async (_chat, text) => { replies.push(text) }, lang: 'en' }).onSplitCalendarAnswer
  const logs: string[] = []
  const realError = console.error
  console.error = (...a: unknown[]) => { if (String(a[0]).startsWith(LOG)) logs.push(a.map(String).join(' ')); else realError(...a) }
  try {
    await story(s, list, sent, replies, logs, press)
  } finally {
    console.error = realError
    delete http.answerRefusal
  }
}

async function story(
  s: Story, list: ReturnType<typeof makeList>, sent: { text: string; extra?: Record<string, unknown> }[], replies: string[], logs: string[],
  press: (chat: string, data: string) => Promise<void>,
): Promise<void> {
  const { c, k, repos } = s
  const rows = async (ticker: string) => repos.splitCalendarRepo.listForTicker(ticker)
  const board = async () => jsonOf(await c.req('GET', '/split-calendar', undefined, c.token))
  const readAt = async () => (await repos.settingsRepo.getAll())[SPLIT_CALENDAR_READ_AT]
  /** One read at `hms` of `day`: its result and every message it sent. */
  const read = async (day: ISODate, hms: string) => {
    const before = sent.length
    s.at(day, hms)
    const result = await runSplitCalendar(k.deps)
    return { result, msgs: sent.slice(before) }
  }

  // ---- Mon 04:15: the first list, 13 upcoming rows
  list.rows = firstList()
  c.ok(list.rows.length === 13 && list.rows.every((r) => r.effectiveOn > '2027-11-10'), 'the fake list holds 13 upcoming rows, RFZA to RFZL and CHLT, all dated after 2027-11-10')
  const first = await read(MON, '04:15:00')
  const stored = (await Promise.all(list.rows.map((r) => rows(r.symbol)))).flat()
  c.ok(typeof first.result === 'object' && first.result.rows === 13 && stored.length === 13 && stored.every((r) => r.missed === 0), `Mon 04:15: the 13 rows are stored, none missed: ${JSON.stringify(first.result)}`)
  const readFirst = await readAt()
  c.ok(readFirst === etInstant(MON, '04:15:00').toISOString() && (await board()).refusal === null && first.msgs.length === 1 && first.msgs[0]!.text === advance('CHLT', 2, 1, CHLT_DAY, noRun()),
    `the read time is Monday 04:15's, there is no state, and the one message is CHLT's advance notice: ${JSON.stringify(first.msgs.map((m) => m.text))}`)

  // ---- Mon 12:15: the list lacks 8 of the 13 (CHLT among them) and adds RFZN
  const lacking = ['CHLT', 'RFZA', 'RFZB', 'RFZC', 'RFZD', 'RFZE', 'RFZF', 'RFZG']
  list.rows = [...list.rows.filter((r) => !lacking.includes(r.symbol)), { symbol: 'RFZN', effectiveOn: '2027-11-24', ratio: '2 : 1' }]
  const second = await read(MON, '12:15:00')
  const afterSecond = (await Promise.all(lacking.map((x) => rows(x)))).flat()
  c.ok(second.result === 'refused' && (await rows('RFZN')).length === 0 && afterSecond.length === 8 && afterSecond.every((r) => r.missed === 0) && (await readAt()) === readFirst,
    `Mon 12:15: the list lacks 8 of the 13 and adds RFZN: refused, RFZN has no row, the 8 keep missed 0, the read time is still Monday 04:15's: ${JSON.stringify(second.result)}`)
  c.ok(same(logs, [`${LOG} the answer lacks 8 of the 13 upcoming entries the last answers listed (held: 8); nothing applied, waiting for the owner`]), `the read logs one line with the counts: ${JSON.stringify(logs)}`)
  const state = (await board()).refusal
  const token: string = state?.token
  const question = t('calendar-refusal-question', 'en', {
    missing: 8, listed: 13, examples: `CHLT ${CHLT_DAY}, RFZA 2027-11-11, RFZB 2027-11-12, RFZC 2027-11-13, RFZD 2027-11-14 ${t('calendar-refusal-more', 'en', { n: 3 })}`,
  })
  c.ok(/^[0-9a-f]{12}$/.test(token) && state.missing === 8 && state.listed === 13 && state.answer === null && state.examples[0].ticker === 'CHLT', `the state has a token of 12 hex characters, 8 of 13, no answer, CHLT first among the examples: ${JSON.stringify(state)}`)
  const keyboard = (second.msgs[0]?.extra as { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } | undefined)?.reply_markup?.inline_keyboard[0]?.map((b) => b.callback_data)
  c.ok(second.msgs.length === 1 && second.msgs[0]!.text === question && same(keyboard, [`sc:a:${token}`, `sc:k:${token}`]), `one calendar-refusal-question message, CHLT first among the examples, with the buttons sc:a and sc:k of the token: ${JSON.stringify(second.msgs.map((m) => m.text))}`)

  // ---- Mon 20:15: the same answer
  const third = await read(MON, '20:15:00')
  c.ok(third.result === 'refused' && third.msgs.length === 0 && (await board()).refusal.token === token && (await rows('RFZN')).length === 0 && logs.length === 2,
    'Mon 20:15: the same answer is refused again, no second question, the token stays t1')

  // ---- Keep
  await press('chat-1', `sc:k:${token}`)
  c.ok(same(replies, [t('calendar-refusal-kept', 'en')]) && (await board()).refusal.answer === 'keep' && (await board()).refusal.token === token, `Keep on t1: the reply is calendar-refusal-kept and the board's answer is keep: ${JSON.stringify(replies)}`)

  // ---- Tue 04:15 and 08:03
  const tue = await read(TUE, '04:15:00')
  c.ok(tue.result === 'refused' && tue.msgs.length === 0 && (await rows('RFZN')).length === 0 && (await readAt()) === readFirst, 'Tue 04:15: the same answer: refused, nothing stored, no question')
  s.at(TUE, '08:03:20')
  const before = sent.length
  await s.run()
  c.ok(same(sent.slice(before).map((m) => m.text), [t('bars-calendar-kept', 'en', { date: MON, missing: 8 })]),
    `Tue 08:03: the candle run's message holds bars-calendar-kept, dated ${MON} with 8 missing, and no stale line: ${JSON.stringify(sent.slice(before).map((m) => m.text))}`)

  // ---- a stale press and the route
  replies.length = 0
  const asked = list.asked.length
  await press('chat-1', `sc:a:${MADE_UP}`)
  c.ok(same(replies, [t('calendar-refusal-stale', 'en', { state: t('calendar-refusal-stale-newer', 'en') })]) && list.asked.length === asked && (await board()).refusal.token === token && (await board()).refusal.answer === 'keep',
    `a press with a made-up token replies calendar-refusal-stale and changes nothing: ${JSON.stringify(replies)}`)
  const stale = await c.req('POST', '/split-calendar/refusal', { action: 'accept', token: MADE_UP }, c.token)
  c.ok(stale.status === 409 && (await jsonOf(stale)).error === 'stale' && (await board()).refusal.token === token, 'POST /api/split-calendar/refusal with the made-up token -> 409 stale')

  // ---- Accept: one fresh read at once, applied in full
  replies.length = 0
  const told = sent.length
  await press('chat-1', `sc:a:${token}`)
  const afterAccept = (await Promise.all(lacking.map((x) => rows(x)))).flat()
  c.ok(list.asked.length === asked + 1 && (await rows('RFZN')).length === 1 && afterAccept.length === 8 && afterAccept.every((r) => r.missed === 1) && (await readAt()) === etInstant(TUE, '08:03:20').toISOString(),
    'Accept on t1: one fresh read runs at once, applied in full: RFZN is stored, the 8 gain one miss each, the read time is stored')
  c.ok((await board()).refusal === null && same(replies, [t('calendar-refusal-accepted', 'en', { missing: 8 })]) && !sent.slice(told).some((m) => m.text === t('calendar-refusal-ended', 'en', { date: MON })),
    `the state is gone with no calendar-refusal-ended, and the reply is calendar-refusal-accepted naming 8: ${JSON.stringify(replies)}`)

  // ---- Tue 12:15: the 8 turn gone, no question
  const last = await read(TUE, '12:15:00')
  const gone = (await Promise.all(lacking.map((x) => rows(x)))).flat()
  c.ok(typeof last.result === 'object' && gone.length === 8 && gone.every((r) => r.missed === 2) && !sent.some((m, i) => i >= told && m.text === question) && sent.filter((m) => m.text === question).length === 1,
    `Tue 12:15: the same list: the 8 turn gone (missed 2) and no question is sent: ${JSON.stringify(last.result)}`)
  c.ok(same(last.msgs.map((m) => m.text), [goneText('CHLT', CHLT_DAY)]), `CHLT's entry was announced, so one calendar-split-gone names it: ${JSON.stringify(last.msgs.map((m) => m.text))}`)
}
