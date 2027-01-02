/**
 * The MR split hold story of a calendar entry with no readable ratio (#234, called by e2e-split-holds.ts): SHRT has two buckets of 25 shares bought at
 * 40.00 (50 shares) and the split calendar lists a split for Tuesday 2027-12-07 whose ratio text cannot be read.
 *   Mon 04:15  the calendar is read: the entry is stored with no ratio
 *   Tue 07:30  the morning job holds the run (no ratio on the hold, the pre-fill has the shares before and no figures after), `/status` says so;
 *              a confirmed answer is refused 422 `split-ratio-needed`, nothing is stored
 *   Tue 07:40  an edited answer of 7 : 10 (numerator 7, denominator 10) with 35 shares stores 35 shares and releases the hold
 *              the answer's hook plans the day's orders: sells for the 35 shares (the positive control of the empty list during the hold)
 *   Tue 07:45  the morning job runs again: the orders are unchanged and the run is not held again
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { runMorningPipeline } from '../apps/server/src/pipeline/day'
import { runSplitCalendar } from '../apps/server/src/pipeline/split-calendar'
import { openSplitStatusLines } from '../apps/server/src/wire/split-hold-status'
import { jsonOf } from './e2e-ctx'
import type { HoldKit } from './e2e-split-holds'

const TUE: ISODate = '2027-12-07'
const MON: ISODate = prevTradingDay(TUE)
const NAME = 'E2E split MR ratio'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function mrSplitHoldRatio(k: HoldKit): Promise<void> {
  const { c, repos, list } = k
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  const post = (path: string, body: unknown) => c.req('POST', path, body, c.token)
  k.live.add('SHRT')
  k.closes.SHRT = parseUsd('40.00')

  // ---- the run: two buckets of 25 shares seeded as buy fills, the stored close of the day before
  k.at(MON, '04:00:00')
  const created = await post('/mr/runs', {
    name: NAME, ticker: 'SHRT', poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 400_000, buckets: [{ shares: 25, buyPrice: '40.00', filledOn: '2027-12-01' }, { shares: 25, buyPrice: '40.00', filledOn: '2027-12-02' }] },
  })
  c.ok(created.status === 201, 'POST /api/mr/runs SHRT (two seeded buckets of 25 shares at 40.00) -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  await repos.priceHistoryRepo.upsertMany([{ ticker: 'SHRT', tradeDate: MON, close: k.closes.SHRT }])
  const shares = async () => ((await get(`/mr/runs/${id}`)).state.buckets as any[]).reduce((n, b) => n + (b.state === 'empty' ? 0 : b.shares), 0)

  // ---- Monday: the calendar lists a split whose ratio cannot be read
  list.rows = [{ symbol: 'SHRT', effectiveOn: TUE, ratio: 'n/a' }]
  k.at(MON, '04:15:00')
  const read = await runSplitCalendar(k.deps)
  const entry = (await repos.splitCalendarRepo.listForTicker('SHRT'))[0]
  c.ok(typeof read === 'object' && entry?.effectiveOn === TUE && entry.numerator === null && entry.denominator === null,
    `Mon 04:15: the calendar read stores SHRT's entry of ${TUE} with no ratio: ${JSON.stringify(entry)}`)

  // ---- Tuesday 07:30: held, with no ratio
  k.at(TUE, '07:30:00')
  c.ok((await runMorningPipeline(k.deps)) === 'sent', `Tue 07:30: the morning pipeline ran with the run held`)
  const split = await get(`/runs/${id}/split`)
  c.ok(split.hold?.effectiveOn === TUE && split.hold.numerator === null && split.hold.denominator === null && split.hold.source === 'calendar'
    && split.prefill.sharesBefore === 50 && split.prefill.sharesAfter === null && split.prefill.cashInLieuCents === null && split.answers.length === 0,
  `GET /api/runs/:id/split: held for ${TUE} with a null ratio and the pre-fill of 50 shares before: ${JSON.stringify(split)}`)
  c.ok(same(await get(`/mr/runs/${id}/orders?date=${TUE}`), []), 'no order is planned for the held run')
  const lines = (await openSplitStatusLines(repos, TUE, 'en')).filter((l) => l.includes('SHRT'))
  c.ok(same(lines, [`Run ${id} "${NAME}" (SHRT): Paused: a split, not answered`]), `/status says the run is paused: ${JSON.stringify(lines)}`)

  // ---- a confirmed answer needs a ratio
  const refused = await post(`/runs/${id}/split-answers`, { effectiveOn: TUE, kind: 'confirmed', sharesBefore: 50, cashInLieuCents: 0 })
  c.ok(refused.status === 422 && (await jsonOf(refused)).error === 'split-ratio-needed' && (await get(`/runs/${id}/split`)).hold !== null && (await shares()) === 50,
    `a confirmed answer -> 422 split-ratio-needed, nothing is stored, the run holds 50 shares: ${refused.status}`)

  // ---- Tuesday 07:40: the owner enters the ratio with the edited figures
  k.at(TUE, '07:40:00')
  const answered = await post(`/runs/${id}/split-answers`, { effectiveOn: TUE, kind: 'edited', numerator: 7, denominator: 10, sharesBefore: 50, sharesAfter: 35, cashInLieuCents: 0 })
  const answer = (await jsonOf(answered)).answer
  c.ok(answered.status === 201 && answer.kind === 'edited' && answer.numerator === 7 && answer.denominator === 10 && answer.sharesBefore === 50 && answer.sharesAfter === 35 && answer.cashInLieuCents === 0,
    `POST /api/runs/:id/split-answers (edited, 7 : 10, 35 shares, no cash) -> 201: ${JSON.stringify(answer)}`)
  c.ok((await shares()) === 35 && (await get(`/runs/${id}/split`)).hold === null && same((await openSplitStatusLines(repos, TUE, 'en')).filter((l) => l.includes('SHRT')), []),
    `the run holds 35 shares, the hold is released and /status no longer names it: ${await shares()}`)

  // ---- the control: the answer's hook planned the day's orders (before any rerun), and the morning job leaves them as they are
  const orders = async () => (await get(`/mr/runs/${id}/orders?date=${TUE}`)) as { kind: string; shares: number; limitPrice: string }[]
  const planned = await orders()
  const sold = planned.filter((o) => o.kind.startsWith('sell')).reduce((n, o) => n + o.shares, 0)
  // 40.00 read through 7 : 10 is 57.14: a buy priced on the old close would be near 40.00.
  c.ok(planned.length > 0 && sold === 35 && planned.some((o) => o.kind === 'buy_loc' && BigInt(o.limitPrice) > 500_000n), `after the answer the run has orders for ${TUE}, its sells cover the 35 shares and its buy is on the close read through the answer: ${JSON.stringify(planned)}`)
  k.at(TUE, '07:45:00')
  c.ok((await runMorningPipeline(k.deps)) === 'sent', 'Tue 07:45: the morning pipeline ran again with the hold released')
  c.ok(same(await orders(), planned) && (await get(`/runs/${id}/split`)).hold === null, 'the rerun leaves the orders as they were and does not hold the run again')
  k.live.delete('SHRT')
}
