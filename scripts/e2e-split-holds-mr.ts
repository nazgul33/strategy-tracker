/**
 * The mean reversion split hold story (G15, called by e2e-split-holds.ts): SHMR has three buckets of 15 shares bought at 40.00 (45 shares, cash 4000.00)
 * and the split calendar lists a 1-for-10 split for Monday 2027-12-06.
 *   Fri 04:15  the calendar is read: the entry is stored, the run is not held yet
 *   Mon 07:30  the morning job pauses the run (no orders, one message: paused, with the question and the pre-fill, and no held line); a screenshot sell
 *              dated Monday is parked, its confirm and a typed fill are refused `split-held`
 *   Mon 07:40  Telegram [4 shares]: 2, 1, 1 shares (the 4 whole shares by largest remainder, the oldest bucket first), each bucket keeping its cost,
 *              one `split` ledger row for the cash; the run goes on, and the reply says that a fill of today (the parked sell) leaves the day without a
 *              new list; the parked sell confirms; the route shows the answer
 *   Tue 07:30  the morning job plans the day's orders from the adjusted buckets and sends the digest
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitHoldAnswer, type SplitHoldRunView } from '../packages/telegram/src/split-holds'
import { renderTodayAnswer } from '../packages/telegram/src/split-pause'
import { runMorningPipeline } from '../apps/server/src/pipeline/day'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import { jsonOf } from './e2e-ctx'
import type { HoldKit } from './e2e-split-holds'

const MON: ISODate = '2027-12-06'
const TUE: ISODate = '2027-12-07'
const FRI: ISODate = prevTradingDay(MON)
const NAME = 'E2E split MR'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const SELL = { base64: Buffer.from('e2e-split-hold-sell').toString('base64'), mime: 'image/png' }

export async function mrSplitHold(k: HoldKit): Promise<void> {
  const { c, repos, list, sends, replies } = k
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  k.live.add('SHMR')
  k.closes.SHMR = parseUsd('40.00')

  // ---- the run: three buckets of 15 shares seeded as buy fills, the stored close of the day before
  k.at(FRI, '04:00:00')
  const created = await c.req('POST', '/mr/runs', {
    name: NAME, ticker: 'SHMR', poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 400_000, buckets: [{ shares: 15, buyPrice: '40.00', filledOn: '2027-11-29' }, { shares: 15, buyPrice: '40.00', filledOn: '2027-11-30' }, { shares: 15, buyPrice: '40.00', filledOn: '2027-12-01' }] },
  }, c.token)
  c.ok(created.status === 201, 'POST /api/mr/runs SHMR (three seeded buckets of 15 shares at 40.00, cash 4000.00) -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  await repos.priceHistoryRepo.upsertMany([{ ticker: 'SHMR', tradeDate: FRI, close: k.closes.SHMR }])
  const view = (extra: Partial<SplitHoldRunView> = {}): SplitHoldRunView => ({ strategy: 'MR', runId: id, name: NAME, ticker: 'SHMR', effectiveOn: MON, numerator: 1, denominator: 10, ...extra })
  const state = async () => (await get(`/mr/runs/${id}`)).state
  const held = (s: any) => s.buckets.filter((b: any) => b.state !== 'empty').map((b: any) => [b.index, b.shares, b.buyPrice])

  // ---- Friday: the calendar lists the split, the run is not held before its day
  list.rows = [{ symbol: 'SHMR', effectiveOn: MON, ratio: '1 : 10' }]
  k.at(FRI, '04:15:00')
  const read = await runSplitCalendar(k.deps)
  const entry = (await repos.splitCalendarRepo.listForTicker('SHMR'))[0]
  c.ok(typeof read === 'object' && read.rows >= 1 && entry?.effectiveOn === MON && entry.numerator === 1 && entry.denominator === 10,
    `Fri 04:15: the calendar read stores SHMR's 1-for-10 entry of ${MON}: ${JSON.stringify(read)}`)
  c.ok((await get(`/runs/${id}/split`)).hold === null, `before ${MON} the run is not held: GET /api/runs/:id/split has no hold`)

  // ---- Monday 07:30: held
  k.at(MON, '07:30:00')
  const before = sends.length
  c.ok((await runMorningPipeline(k.deps)) === 'sent', `Mon 07:30: the morning pipeline ran with the run held`)
  const said = sends.slice(before).filter((s) => s.text.includes('SHMR'))
  const question = [
    t('split-pause-head', 'en', { ticker: 'SHMR', ratio: t('split-pause-ratio', 'en', { num: 1, den: 10 }), day: MON, id, name: NAME }),
    t('split-pause-ask', 'en', { before: 45 }), t('split-pause-ask-lieu', 'en', { shares: 4, cash: '200.00' }),
  ].join('\n')
  const buttons = JSON.stringify((said[0]?.extra as any)?.reply_markup?.inline_keyboard)
  c.ok(said.length === 1 && said[0]!.text === question && buttons.includes(`sp:c:${id}:${MON}:20000:4`) && buttons.includes(`sp:n:${id}:${MON}`),
    `one message, paused and asked (4 shares from 45, $200.00 in lieu, [4 shares] and [No split]), no held line and no digest: ${JSON.stringify(said.map((s) => s.text))}`)
  c.ok(same(await get(`/mr/runs/${id}/orders?date=${MON}`), []), 'no order is planned for the held run')
  const split = await get(`/runs/${id}/split`)
  c.ok(split.hold?.effectiveOn === MON && split.hold.numerator === 1 && split.hold.denominator === 10 && split.hold.source === 'calendar' && same(split.prefill, { sharesBefore: 45, close: { price: '400000', terms: 'old' }, sharesAfter: 4, cashInLieuCents: 20_000 }) && split.answers.length === 0,
    `GET /api/runs/:id/split: held for ${MON}, the pre-fill 45 -> 4 shares and 20000c: ${JSON.stringify(split.prefill)}`)

  // ---- a screenshot sell of the split day is parked, its confirm and a typed fill are refused
  await c.photo([{ side: 'sell', ticker: 'SHMR', shares: 2, price: '330.00', fee: '0.10', date: MON }], SELL, 'mr')
  const parked = ((await get('/mr/pending')) as any[]).filter((p) => p.runId === id)
  c.ok(parked.length === 1 && parked[0].side === 'sell' && parked[0].shares === 2 && parked[0].filledOn === MON, `the screenshot sell is taken in and parked in Pending: ${JSON.stringify(parked.map((p) => [p.side, p.shares, p.filledOn]))}`)
  const refused = await c.req('POST', `/mr/pending/${parked[0].id}/confirm`, {}, c.token)
  c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'split-held', 'its confirm -> 409 split-held')
  const typed = await c.req('POST', `/mr/runs/${id}/fills`, { side: 'sell', shares: 2, price: '330.00', filledOn: MON }, c.token)
  c.ok(typed.status === 409 && (await jsonOf(typed)).error === 'split-held' && same(held(await state()), [[0, 15, '400000'], [1, 15, '400000'], [2, 15, '400000']]),
    'a typed fill of the day -> 409 split-held; the buckets are still 15, 15, 15 at 40.00')

  // ---- Monday 07:40: "Confirm" on Telegram
  k.at(MON, '07:40:00')
  const cashBefore = (await state()).cashCents
  const mark = sends.length
  await k.press(`sp:c:${id}:${MON}:100:4`)
  c.ok(replies.length === 1 && replies[0]!.startsWith('The figures changed since this question was sent.') && replies[0]!.includes('cash in lieu $200.00') && (await get(`/runs/${id}/split`)).hold !== null && (await state()).cashCents === cashBefore,
    `a Confirm that carries other cash stores nothing and says the current figures: ${JSON.stringify(replies)}`)
  await k.press(`sp:c:${id}:${MON}:20000:4`)
  const noList = renderTodayAnswer({ kind: 'fill', fills: [{ side: 'sell', shares: 2, price: parseUsd('330.00'), waiting: true }], voided: [], numerator: 1, denominator: 10 }, 'en', 'SHMR')
  c.ok(replies.length === 2 && replies[1] === `${renderSplitHoldAnswer({ ...view(), kind: 'confirmed', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 20_000 }, 'en')}\n${noList}`,
    `the reply names the stored figures, and that the parked fill of today leaves the day without a new list: ${JSON.stringify(replies)}`)
  const after = await state()
  c.ok(same(held(after), [[0, 2, '3000000'], [1, 1, '6000000'], [2, 1, '6000000']]) && after.closed.length === 0,
    `the buckets are 2, 1, 1 shares (the spare whole share to the oldest bucket) and keep their cost of 600.00: ${JSON.stringify(held(after))}`)
  const ledger = (await repos.ledgerRepo.listForRun(id)).filter((l) => l.kind === 'split')
  c.ok(after.cashCents === cashBefore + 20_000 && ledger.length === 1 && ledger[0]!.amountCents === 20_000, `the cash in lieu is added once, with one split ledger row: ${after.cashCents} (was ${cashBefore})`)
  c.ok(same(await get(`/mr/runs/${id}/orders?date=${MON}`), []) && sends.slice(mark).every((s) => !s.text.includes('SHMR')), `no order is planned and nothing is sent for ${MON}`)

  // ---- the parked sell confirms; the route shows the answer
  const confirmed = await c.req('POST', `/mr/pending/${parked[0].id}/confirm`, {}, c.token)
  c.ok(confirmed.status === 200, `the parked sell now confirms -> 200: ${confirmed.status}`)
  const sold = await state()
  const fills = ((await get(`/mr/runs/${id}/fills`)) as any[]).filter((f) => f.side === 'sell')
  c.ok(fills.length === 1 && fills[0].shares === 2 && fills[0].filledOn === MON && same(held(sold), [[1, 1, '6000000'], [2, 1, '6000000']]) && sold.cashCents === after.cashCents + 66_000 - 10,
    `the sell of 2 shares @ 330.00 booked into bucket 0: cash ${sold.cashCents}`)
  const answers = (await get(`/runs/${id}/split`)).answers
  c.ok((await get(`/runs/${id}/split`)).hold === null && answers.length === 1 && answers[0].kind === 'confirmed' && answers[0].effectiveOn === MON && answers[0].sharesBefore === 45 && answers[0].sharesAfter === 4 && answers[0].cashInLieuCents === 20_000 && !('stateBefore' in answers[0]),
    `GET /api/runs/:id/split shows the answer and no hold: ${JSON.stringify(answers)}`)
  const quiet = sends.length
  await k.press(`sp:c:${id}:${MON}:20000:4`)
  c.ok(replies.length === 3 && replies[2]!.startsWith('Already answered.') && sends.length === quiet, 'a second press replies with what is stored and plans nothing again')

  // ---- Tuesday 07:30: the day's orders from the adjusted buckets, on the close in the new terms
  k.closes.SHMR = parseUsd('400.00')
  k.at(TUE, '07:30:00')
  await runMorningPipeline(k.deps)
  const orders = ((await get(`/mr/runs/${id}/orders?date=${TUE}`)) as any[]).filter((o) => o.status === 'open')
  const sells = orders.filter((o) => o.kind === 'sell_loc').sort((a, b) => a.bucketIdx - b.bucketIdx)
  c.ok(same(sells.map((o) => [o.bucketIdx, o.shares]), [[1, 1], [2, 1]]) && sells.every((o) => BigInt(o.limitPrice) > 6_000_000n) && orders.some((o) => o.kind === 'buy_loc'),
    `Tue 07:30: the orders are planned from the adjusted buckets (sells of 1 and 1 shares above 600.00) and a buy: ${JSON.stringify(orders.map((o) => [o.kind, o.bucketIdx, o.shares, o.limitPrice]))}`)
  const digest = sends.slice(quiet).filter((s) => s.text.includes('SHMR'))
  c.ok(digest.length === 1 && digest[0]!.text.includes(`Last close: 400.00 (${MON})`) && digest[0]!.text.includes('Sell  LOC  1 sh'),
    `the digest is sent, on the close of ${MON} in the new terms: ${JSON.stringify(digest.map((s) => s.text.split('\n').slice(0, 3)))}`)
  k.live.delete('SHMR')
}
