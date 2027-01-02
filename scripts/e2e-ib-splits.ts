/**
 * The split steps of the Infinite Buying e2e step (see e2e-ib.ts; e2e-ib-end.ts calls them in their place on the timeline).
 *   Day 8, cycle 1: the provider reports a 2-for-1 split dated that morning. It is recorded with a refresh of the stored closes and announced, and it
 *   pauses the run, whose books count it. He presses Resume: the day's orders go out on the assumed split. The owner answers "Split as assumed", takes that back, denies the split, takes that back and answers with the button.
 *   Days 11 and 12, cycle 2: a 3-for-2 split the provider never reports. A close at two thirds is in no split band, so nothing holds the run; the owner
 *   enters the split by hand. No stored close changes, the replay divides the earlier closes, and the half share is rounded down and then fixed.
 *   Days 13 and 14: a halved close pauses the run. A split entered by hand answers it; the answer is taken back and the split removed, which pauses
 *   the run again, and "no split" answers that.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { roundDiv } from '../packages/core/src/money'
import { ibBooks, splitBand, type IbCorrection, type IbCycleParams } from '../packages/strategies/src/infinite-buying'
import { t } from '../packages/telegram/src/i18n'
import { splitOrderText } from '../packages/telegram/src/split-pause'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import { makeIbActions } from '../apps/server/src/wire/ib-actions'
import { jsonOf } from './e2e-ctx'
import { morning, sentOf } from './e2e-ib-assumed-kit'
import { booksChanged, cancelText, checkOrders, kindsOf, markOf, partsText } from './e2e-ib-day-kit'
import { D, NAME, TICKER, booksOn, head, linesOn, px, usd, type IbKit } from './e2e-ib-kit'

type Later = { effectiveOn: ISODate; ratioNum: number; ratioDen: number; afterClose: boolean }
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
// Every figure of the run page: the books and the plan, without the list of what is assumed.
const figures = (d: any): string => JSON.stringify([d.books, { ...d.plan, assumedSplits: null }])
// A Map does not survive JSON.stringify, so the stored closes are compared as text.
const closesOf = async (k: IbKit): Promise<string> => [...(await k.stored())].map(([date, close]) => `${date} ${close}`).join(', ')
const splitRows = async (k: IbKit) => (await k.repos.priceSplitRepo.listForTicker(TICKER)).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`)

/** The job of `day` at `hhmm` (`morning` of e2e-ib-assumed-kit.ts: its counts and the new messages about IBTQ); no pass of these steps fails for a run. */
async function pass(k: IbKit, day: ISODate, hhmm = '04:30') {
  const res = await morning(k, day, false, hhmm)
  k.c.ok(res.counts.failed === 0, `${day} ${hhmm}: the job failed for no run: ${JSON.stringify(res.counts)}`)
  return res
}

/** A morning with nothing special: the job sends the orders of `day`. */
export async function ordinaryMorning(k: IbKit, day: ISODate, cycle: number): Promise<void> {
  const { counts, msgs } = await pass(k, day)
  k.c.ok(counts.sent === 1 && msgs.length === 1 && msgs[0]!.includes(head(day, cycle)), `the job sent the orders of ${day}`)
}

export async function checkProviderSplit(k: IbKit): Promise<void> {
  const { c } = k
  const id = k.state.id
  const runs = `/ib/runs/${id}`
  const E = D(8)
  const half = (d: ISODate): bigint => k.close(d) / 2n
  const plain = k.at(E)
  const storedBefore = await k.stored()
  const closesBefore = await closesOf(k)

  // ---- 1. day 8, 04:30: the provider reports a 2-for-1 split dated today --------
  const { counts, msgs } = await pass(k, E)
  const storedAfter = await k.stored()
  const closesAfter = await closesOf(k)
  const earlier = [...storedBefore.keys()]
  c.ok(same(await splitRows(k), [`${E} 2:1 provider`]), `price_splits has the provider's 2:1 split of ${E}`)
  c.ok(earlier.length === 7 && earlier.every((d) => d < E && storedBefore.get(d) === k.close(d) && storedAfter.get(d) === half(d)) && storedAfter.get(D(7)) === half(D(7)) && storedAfter.size === 8 && closesAfter !== closesBefore,
    `the ${earlier.length} closes stored before the split are halved (${px(k.close(D(6)))} -> ${px(half(D(6)))}), and the last close is stored halved: ${px(half(D(7)))}`)
  k.ledger.corrections.push({ id: 1, kind: 'split', effectiveOn: E, ratioNum: 2, ratioDen: 1 })
  const split = k.at(E)
  const notice = renderSplitRecorded({ ticker: TICKER, effectiveOn: E, numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], paused: [{ id, name: NAME }], answerDiffers: [], nearOwnerSplit: null }, 'en')
  const told = [
    t('split-pause-head', 'en', { ticker: TICKER, ratio: t('split-pause-ratio', 'en', { num: 2, den: 1 }), day: E, id, name: NAME }),
    t('split-pause-ib-recorded', 'en', { shares: split.b.shares }),
  ].join('\n')
  c.ok(counts.sent === 0 && counts.paused === 1 && same(msgs, [told, notice]) && (await markOf(k, E)) === null,
    `the job pauses the run, tells the owner to compare ${split.b.shares} sh and reports the record; no orders were out, so none are cancelled: ${JSON.stringify(msgs)}`)
  const resumeData = `sp:r:${id}:${E}`
  c.ok(k.extras.length === 1 && k.extras[0]!.text === told && same((k.extras[0]!.extra as any).reply_markup.inline_keyboard, [[{ text: t('split-pause-btn-resume', 'en'), callback_data: resumeData }]]),
    `the pause message carries one button, "${t('split-pause-btn-resume', 'en')}" (${resumeData})`)
  const paused = await k.detail()
  c.ok(paused.run.status === 'paused' && paused.run.pauseCause === 'split' && paused.plan.blocked === 'paused' && paused.plan.orders.length === 0 && paused.books.shares === plain.b.shares * 2,
    `the run is paused for the split, plans nothing, and its books count ${paused.books.shares} sh already`)

  // ---- he compares with the broker and presses Resume: today's orders go out by the same act
  k.clock(E, '04:40')
  const before = k.texts().length
  const resumed = await k.send('PATCH', runs, { status: 'active' })
  const orders = k.texts().slice(before)
  c.ok(resumed.status === 200 && same((await jsonOf(resumed)).today, { kind: 'sent', same: false }) && orders.length === 1 && orders[0]!.includes(head(E, 1)), `PATCH status active -> 200: the orders of ${E} are sent: ${orders.length}`)
  const line = t('ib-assumed-split', 'en', { num: 2, den: 1, date: E, shares: split.b.shares, avg: px(split.b.avg), sharesBefore: plain.b.shares, avgBefore: px(plain.b.avg) })
  c.ok(orders[0]!.includes(line) && orders[0]!.includes(t('ib-assumed-split-how', 'en')), `the orders message explains the assumption: ${line}`)
  c.ok(k.normalLines(E, false).every((l) => orders[0]!.includes(l)) && split.text === plain.text, `and its orders are for the doubled position, T unchanged at ${split.text}: ${k.normalLines(E, false).join(' | ')}`)
  const data = `ib:s:${id}:${E}`
  const button = k.extras.at(-1)
  c.ok(k.extras.length === 2 && button!.text === orders[0] && same((button!.extra as any).reply_markup.inline_keyboard, [[{ text: t('ib-btn-split-assumed', 'en'), callback_data: data }]]),
    `the message carries one button, "${t('ib-btn-split-assumed', 'en')}" (${data})`)
  const assumed = await k.detail()
  const halved = [D(3), D(4), D(5), D(6), D(7)].map((d) => half(d).toString())
  c.ok(assumed.run.status === 'active' && assumed.run.pauseCause === null && assumed.plan.blocked === null && assumed.books.shares === plain.b.shares * 2 && assumed.plan.shares === split.b.shares
    && assumed.plan.avg === split.b.avg.toString() && same(assumed.plan.prevCloses, halved),
  `the resumed run is active again and its page shows the doubled count: ${plain.b.shares} -> ${assumed.books.shares} sh, average ${px(plain.b.avg)} -> ${px(split.b.avg)}`)
  const banner = assumed.plan.assumedSplits
  c.ok(banner.length === 1 && banner[0].effectiveOn === E && banner[0].source === 'provider' && banner[0].ratioNum === 2 && banner[0].ratioDen === 1 && banner[0].sharesBefore === plain.b.shares && banner[0].shares === split.b.shares,
    'the plan lists the assumed split with the count before and after it')

  // ---- 2. the dashboard counts the doubled shares at the newest (halved) close ---
  k.clock(E, '10:00')
  await k.dash('with the split assumed', { shares: split.b.shares, cashCents: split.b.cashCents, close: half(D(7)), closeDate: D(7) })

  // ---- 3. "Split as assumed" changes no figure ------------------------------------
  const yes = await k.send('POST', `${runs}/corrections`, { kind: 'split', effectiveOn: E })
  const yesId = (await jsonOf(yes)).id
  const accepted = await k.detail()
  c.ok(yes.status === 201 && figures(accepted) === figures(assumed) && accepted.plan.assumedSplits.length === 0, 'POST /corrections { kind: split } for that day -> 201: nothing is assumed any more and no figure changed')

  // ---- 4. taken back, then "no split": the old count and the closes as traded ----
  const back = await k.send('DELETE', `${runs}/corrections/${yesId}`)
  const again = await k.detail()
  c.ok(back.status === 204 && figures(again) === figures(assumed) && again.plan.assumedSplits.length === 1, 'DELETE /corrections/:id -> 204: the split is assumed again')
  const no = await k.send('POST', `${runs}/corrections`, { kind: 'none', effectiveOn: E })
  const noId = (await jsonOf(no)).id
  const denied = await k.detail()
  const traded = [D(3), D(4), D(5), D(6), D(7)].map((d) => k.close(d).toString())
  c.ok(no.status === 201 && denied.books.shares === plain.b.shares && denied.plan.shares === plain.b.shares && denied.plan.avg === plain.b.avg.toString() && denied.plan.assumedSplits.length === 0,
    `POST /corrections { kind: none } for that day -> 201: the run denies the split and holds ${plain.b.shares} sh at ${px(plain.b.avg)} again`)
  c.ok(denied.plan.lastClose === k.close(D(7)).toString() && same(denied.plan.prevCloses, traded) && (await closesOf(k)) === closesAfter,
    `its plan reads the closes as they traded (last close ${px(k.close(D(7)))}), with no stored close changed`)
  await k.dash('while the run denies the split', { shares: plain.b.shares, cashCents: plain.b.cashCents, close: k.close(D(7)), closeDate: D(7) })

  // ---- 5. taken back again and answered with the button of the morning message ---
  const undo = await k.send('DELETE', `${runs}/corrections/${noId}`)
  const replies: string[] = []
  await makeIbActions({ repos: k.repos, allowedChatIds: ['chat-1'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today: k.today, now: k.now, splitHooks: k.splitHooks }).onIbAction('chat-1', data)
  const final = await k.detail()
  const answers = (await k.get(`${runs}/corrections`)) as any[]
  c.ok(undo.status === 204 && same(replies, [t('ib-split-confirmed', 'en', { name: NAME, ticker: TICKER, num: 2, den: 1, date: E })]), `the button books the split as assumed and answers: ${replies[0]}`)
  c.ok(figures(final) === figures(accepted) && answers.length === 1 && answers[0].kind === 'split' && answers[0].ratioNum === 2 && answers[0].ratioDen === 1 && answers[0].answersSplit === true,
    'the run is on the split books again, with one correction: the answer, which can be taken back')
  c.ok(same(await splitRows(k), [`${E} 2:1 provider`]) && (await closesOf(k)) === closesAfter, 'no answer changed price_splits or a stored close')
  const day7 = (await k.log()).find((e) => e.tradeDate === D(7) && e.kind === 'morning')
  const check = await k.get(`${runs}/log/${day7.id}/check`)
  c.ok(day7.checkable === true && check.same === true && check.now.lastClose === k.close(D(6)).toString(), `the day-7 row, logged before the split was known, still checks out: that morning reads its last close as ${px(k.close(D(6)))}`)
}

/**
 * Cycle 1 once cycle 2 exists is a record: its log rows cannot be checked again, and it lists the splits recorded after it ended (`later`).
 * `notices` are the kinds of cycle 2's notice rows, which are never checkable.
 */
export async function checkCycleOneClosed(k: IbKit, later: Later[], notices: string[] = []): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const cycles = (await k.get(`${runs}/cycles`)) as any[]
  const log = await k.log()
  const first = log.filter((e) => e.tradeDate < D(10))
  const second = log.filter((e) => e.tradeDate >= D(10))
  const named = later.map((s) => `${s.ratioNum}-for-${s.ratioDen} on ${s.effectiveOn}`).join(', ') || 'none'
  c.ok(cycles[1].seq === 1 && same(cycles[1].laterSplits, later) && first.length > 0 && first.every((e) => e.checkable === false && same(e.laterSplits, later)),
    `cycle 1 and each of its ${first.length} log rows list the splits recorded after it (${named}), and no row is checkable`)
  const isNotice = (e: any): boolean => e.kind === 'changed' || e.kind === 'cancelled'
  const planned = second.filter((e) => !isNotice(e))
  c.ok(cycles[0].seq === 2 && cycles[0].laterSplits.length === 0 && planned.length > 0 && planned.every((e) => e.checkable === true) && second.every((e) => e.laterSplits.length === 0)
    && same(second.filter(isNotice).map((e) => e.kind), notices) && second.filter(isNotice).every((e) => e.checkable === false),
  `cycle 2 lists none and its ${planned.length} plan rows are checkable; its notice rows (${notices.join() || 'none'}) are not`)
  const refused = await k.send('GET', `${runs}/log/${first[0].id}/check`)
  const allowed = await k.send('GET', `${runs}/log/${planned[0].id}/check`)
  c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'ib-log-not-checkable' && allowed.status === 200, 'GET /log/:id/check -> 409 ib-log-not-checkable for a row of cycle 1, 200 for a row of cycle 2')
}

/** Day 12: the 3-for-2 split of day 11, which the provider does not report and no split band catches, entered by hand. */
export async function checkSplitByHand(k: IbKit, cycle2: IbCycleParams): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const E = D(11)
  const books = (corrections: IbCorrection[]) => ibBooks(cycle2, k.ledger.second, corrections)
  const old = books([])

  c.ok(splitBand(k.close(D(10)), k.close(E)) === null, `${px(k.close(D(10)))} -> ${px(k.close(E))}, two thirds, is in no split band of the safety net`)
  const { counts, msgs } = await pass(k, D(12))
  const fraction = t('ib-split-fraction', 'en', { ticker: TICKER, num: 3, den: 2, date: E, before: px(usd('5.40')), after: px(usd('3.60')), runs: `#${k.state.id} ${NAME}` })
  const orders = msgs.filter((m) => m.includes(head(D(12), 2)))
  c.ok(counts.sent === 1 && counts.paused === 0 && msgs.length === 2 && orders.length === 1 && msgs.filter((m) => m === fraction).length === 1 && (await k.detail()).plan.shares === old.shares,
    `so day 12 is not held: its orders go out for the ${old.shares} sh on the books and the 3-for-2-like move of day 11 is told once`)

  // ---- 6. the owner enters the split: recorded as the owner's, no stored close changes
  k.clock(D(12), '10:00')
  const storedBefore = await k.stored()
  const closesBefore = await closesOf(k)
  const lastFive = [D(7), D(8), D(9), D(10), E]
  const asStored = lastFive.map((d) => storedBefore.get(d)!)
  const before = await k.detail()
  // The day's orders went out at 04:30: the entered split makes them void.
  const [parts12, sent12] = [await partsText(k, D(12)), await sentOf(k, D(12))]
  const [webBefore, textsBefore] = [k.httpSent.length, k.texts().length]
  const entered = await k.send('POST', `${runs}/splits`, { effectiveOn: E, ratioNum: 3, ratioDen: 2 })
  const { id: answerId, applied } = await jsonOf(entered)
  const split = books([{ id: 1, kind: 'split', effectiveOn: E, ratioNum: 3, ratioDen: 2 }])
  const after = await k.detail()
  c.ok(entered.status === 201 && applied === true && same(await splitRows(k), [`${D(8)} 2:1 provider`, `${E} 3:2 owner`]) && storedBefore.size === 12 && (await closesOf(k)) === closesBefore, `POST /splits 3:2 effective ${E} -> 201: price_splits has the owner's row and none of the ${storedBefore.size} stored closes changed`)
  const divided = lastFive.map((d, n) => (d < E ? roundDiv(asStored[n]! * 2n, 3n) : asStored[n]!))
  c.ok(same(before.plan.prevCloses, asStored.map(String)) && same(after.plan.prevCloses, divided.map(String)) && after.plan.lastClose === k.close(E).toString(),
    `the plan reads the closes before ${E} divided by 1.5: ${asStored.map(px).join(', ')} -> ${divided.map(px).join(', ')}`)
  c.ok((old.shares * 3) % 2 === 1 && split.shares === (old.shares * 3 - 1) / 2 && after.books.shares === split.shares && after.plan.avg === split.avg.toString() && after.plan.assumedSplits.length === 0,
    `the split is answered for this run and the half share is rounded down: ${old.shares} -> ${after.books.shares} sh at ${px(split.avg)}`)

  const againHead = t('ib-again-head', 'en', { ticker: TICKER, id: k.state.id, time: '04:30' })
  const [cancel, again] = k.httpSent.slice(webBefore)
  c.ok(k.httpSent.length === webBefore + 2 && cancel === cancelText(k, D(12), sent12, { cause: 'split', splitOn: E }) && again!.startsWith(againHead),
    `the entry cancels the ${sent12.length} orders sent today and sends a new list, which says it replaces the one of 04:30`)
  await checkOrders(k, D(12), again!, linesOn(booksOn(cycle2, k.ledger.second, [{ id: 1, kind: 'split', effectiveOn: E, ratioNum: 3, ratioDen: 2 }]), true))
  const parts12new = await partsText(k, D(12))
  const renewed = await k.detail()
  c.ok((await markOf(k, D(12))) === null && parts12new !== parts12 && renewed.plan.blocked === null && (await kindsOf(k, D(12))) === 'cancelled,morning,morning',
    'day 12 has no cancel mark any more: its plan is the new list, and its log has the cancel and a second morning row')

  // ---- "fix shares and price" is an answer too: the split answer is taken back first
  const back = await k.send('DELETE', `${runs}/corrections/${answerId}`)
  const assumed = (await k.detail()).plan.assumedSplits
  c.ok(back.status === 204 && assumed.length === 1 && assumed[0].source === 'owner' && assumed[0].effectiveOn === E && assumed[0].sharesBefore === old.shares && assumed[0].shares === split.shares,
    'the answer taken back: the owner\'s split is assumed, like a provider\'s')
  const fix = await k.send('POST', `${runs}/corrections`, { kind: 'manual', effectiveOn: E, shares: split.shares + 1, avgPrice: '3.60' })
  const fixed = await k.detail()
  c.ok(fix.status === 201 && fixed.books.shares === split.shares + 1 && fixed.plan.avg === usd('3.60').toString() && fixed.plan.assumedSplits.length === 0 && same(fixed.plan.prevCloses, divided.map(String)),
    `POST /corrections { kind: manual } for that day -> 201: ${fixed.books.shares} sh at $3.60 as the broker shows them, the closes still read divided`)
  k.ledger.secondCorrections.push({ id: 2, kind: 'manual', effectiveOn: E, shares: split.shares + 1, avgPrice: usd('3.60') })
  c.ok(same(k.httpSent.slice(webBefore + 2), [booksChanged(k, D(12))]) && (await partsText(k, D(12))) === parts12new,
    'of the two answers after it, the fix sends one notice that the new list no longer matches the books; the list stays as sent')
  const later = await pass(k, D(12), '10:30')
  const webResend = k.httpSent.length
  const resend = await k.send('POST', `${runs}/resend`, {})
  c.ok(later.counts.sent === 0 && later.msgs.length === 0 && (await partsText(k, D(12))) === parts12new && resend.status === 200 && k.httpSent.length === webResend + 1 && k.httpSent.at(-1)!.startsWith(againHead),
    'a pass later that day fixes and sends nothing, and "Resend" sends the new list again, with its head')
}

/** Day 14: the close halved and no split is recorded for it. Two holds, one answered by a split entered by hand, one by "no split". */
export async function checkSplitHolds(k: IbKit, cycle2: IbCycleParams): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const [prev, last, today] = [D(12), D(13), D(14)]
  const held = ibBooks(cycle2, k.ledger.second, k.ledger.secondCorrections)
  const recorded = await splitRows(k)
  const holdText = [t('split-pause-head-jump', 'en', {
    ticker: TICKER, id: k.state.id, name: NAME, before: px(k.close(prev)).slice(1), beforeOn: prev, after: px(k.close(last)).slice(1), afterOn: last, ratio: '2 for 1', day: last,
  }), t('split-pause-ib-enter', 'en')]

  // ---- 6 (the hold). 04:30: the jump test pauses the run; a split entered by hand answers it
  const band = splitBand(k.close(prev), k.close(last))
  c.ok(band?.ratioNum === 2 && band.ratioDen === 1, `the engine reads ${px(k.close(prev))} -> ${px(k.close(last))} as a 2:1 split`)
  const first = await pass(k, today)
  c.ok(first.counts.paused === 1 && first.counts.sent === 0 && first.msgs[0] === holdText.join('\n'),
    `no split is recorded for those days: the job paused the run and sent the split message, not orders: ${JSON.stringify(first.msgs[0])}`)
  c.ok(first.msgs.length === 1, `the job tells about the jump only: the answered split of ${D(8)} stays closed`)
  const paused = await k.detail()
  c.ok(paused.run.status === 'paused' && paused.run.pauseCause === 'split' && paused.plan.blocked === 'paused' && paused.plan.orders.length === 0, 'the run is paused for the split and the plan has no orders')
  const seen = paused.splitHold?.seen
  c.ok(paused.splitHold?.effectiveOn === last && paused.splitHold.found === 'jump' && paused.splitHold.question === true && seen?.beforeOn === prev && seen.afterOn === last && seen.ratioNum === 2 && seen.ratioDen === 1,
    'the detail shows the jump between the two closes, and the 2:1 split they fit')
  const logged = (await k.log()).filter((e) => e.tradeDate === today)
  c.ok(logged.length === 1 && logged[0].kind === 'paused', 'day 14 has one log row, of kind paused, and no morning row')
  const resume = await k.send('PATCH', runs, { status: 'active' })
  c.ok(resume.status === 409 && (await jsonOf(resume)).error === 'split-unanswered', 'PATCH status active while the split is not answered -> 409 split-unanswered')
  const textsAnswer = k.texts().length
  const entered = await k.send('POST', `${runs}/splits`, { effectiveOn: last, ratioNum: 2, ratioDen: 1 })
  const { id: answerId, applied, today: sentToday } = await jsonOf(entered)
  const resumed = await k.detail()
  c.ok(entered.status === 201 && applied === true && same(sentToday, { kind: 'sent', same: false }) && resumed.run.status === 'active' && resumed.splitHold === null && resumed.plan.blocked === null && resumed.books.shares === held.shares * 2
    && k.texts().length === textsAnswer + 1 && k.texts().at(-1)!.includes(head(today, 2)),
  `POST /splits 2:1 effective ${last} -> 201: the run is active again and today's orders go out by the same act, ${held.shares} -> ${resumed.books.shares} sh`)

  // ---- 6a. it was no split: the answer is taken back and the owner's split removed, which stops the run for the jump again
  const sent14 = await sentOf(k, today)
  const back = await k.send('DELETE', `${runs}/corrections/${answerId}`)
  const webRemove = k.httpSent.length
  const removed = await k.send('DELETE', `${runs}/splits/${last}`)
  const { paused: stopped } = await jsonOf(removed)
  c.ok(back.status === 204 && removed.status === 200 && stopped.effectiveOn === last && stopped.found === 'jump' && same(await splitRows(k), recorded) && (await k.detail()).books.shares === held.shares,
    `the answer taken back and DELETE /splits/${last} -> 200 paused: the owner's split is gone, ${held.shares} sh again, and the jump pauses the run at once`)
  const [cancel, asked] = k.httpSent.slice(webRemove)
  // The take-profit is named first, then the day's other orders as the message had them.
  const out = [...sent14.filter((o) => o.type === 'limit'), ...sent14.filter((o) => o.type !== 'limit')]
    .map((o) => splitOrderText({ side: o.side as 'buy' | 'sell', type: o.type as 'loc' | 'limit', shares: o.shares, price: BigInt(o.price!) }, 'en')).join(', ')
  const askedAgain = [holdText[0], t('split-pause-cancel', 'en', { orders: out }), t('split-pause-filled', 'en'), holdText[1]].join('\n')
  c.ok(cancel === cancelText(k, today, sent14, { cause: 'split', splitOn: last }) && asked === askedAgain,
    `the removal cancels the orders sent today and asks about the jump again, naming them: ${JSON.stringify(asked)}`)
  c.ok(k.httpSent.length === webRemove + 2, `the removal stops the run for the jump only: the answered split of ${D(8)} stays closed`)
  const second = await pass(k, today, '05:00')
  c.ok(second.counts.sent === 0 && second.msgs.length === 0 && (await k.detail()).run.status === 'paused', 'the 05:00 pass sends nothing for the run, which is still paused')

  // ---- 6b. "no split": the run is active and gets the day's new list
  const textsNo = k.texts().length
  const no = await k.send('POST', `${runs}/corrections`, { kind: 'none' })
  const answer = await jsonOf(no)
  const freed = await k.detail()
  c.ok(no.status === 201 && typeof answer.id === 'number' && same(answer.today, { kind: 'sent', same: false }) && freed.run.status === 'active' && freed.splitHold === null && freed.plan.blocked === null && freed.plan.orders.length > 0,
    'POST /corrections { kind: none } -> 201: the run is active again and today\'s orders go out by the same act')
  c.ok(same(freed.books, paused.books) && freed.books.shares === held.shares && freed.plan.avg === held.avg.toString() && same(await splitRows(k), recorded), `its books are as they were before the hold: ${held.shares} sh at ${px(held.avg)}, and no split was recorded`)
  const list = k.texts().at(-1)!
  c.ok(k.texts().length === textsNo + 1 && list.startsWith(t('ib-again-head', 'en', { ticker: TICKER, id: k.state.id, time: '04:30' })) && list.includes(head(today, 2)) && list.includes(t('ib-ref-premarket', 'en', { price: px(usd(k.PRE[today]!)) })),
    'the new list says what it replaces, and has the pre-market price the 04:30 pass stored before it paused the run')
  c.ok(freed.plan.provisional === false && freed.plan.ref.source === 'premarket' && freed.plan.ref.price === usd(k.PRE[today]!).toString(), 'the detail is final')
  const third = await pass(k, today, '06:00')
  c.ok(third.counts.sent === 0 && third.msgs.length === 0, 'the 06:00 pass sends nothing more')
}
