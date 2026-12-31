/**
 * A split whose ratio is corrected, the last Infinite Buying step of the operator e2e: one run on a ticker of its own (IBSA: 20 splits, pool 2000.00, cost 0)
 * over three trading days after the split morning story's last, through the real HTTP app, the real 04:30 job family and the real split recorder, wired as
 * main.ts wires it (the owner is told, then the after-split steps run). The closes as traded: 10.00 the day before day 1 and on day 1, 3.40 on day 2 and
 * 3.45 on day 3; the pre-market prices 10.00, 5.02 (the day's reference, stored at 04:30 and kept when the ratio is corrected: a plan with no stored
 * reference is provisional and a corrected ratio resends none) and 3.42.
 *   day 1      the first buy is sent; 100 shares are typed at 10.00
 *   day 2      04:30: the provider reports a 2-for-1 split dated the day: recorded, announced (naming the run), assumed, the orders go out on 200 shares;
 *              10:00: the provider says 3-for-1: the next close request amends it, the notice says so and names the run, and the changed orders go out
 *              once with the replace line on 300 shares (a `resend` row more); the run page is as sent
 *   day 3      the 04:30 pass sends the day's orders and nothing of the amendment
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitRecorded, runList } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { fetchCloseOutcome } from '../apps/server/src/pipeline/close'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { makeIbKit, SPLITS, type IbKit } from './e2e-ib-kit'
import { M } from './e2e-ib-split-morning'
import { closeOthers } from './e2e-split-calendar-ib'

const SA = 'IBSA'
const NAME = 'E2E IB corrected split'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const days: ISODate[] = [nextTradingDay(M(3))]
while (days.length < 3) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (1 to 3), from the one after the split morning story's last. */
export const A = (n: number): ISODate => days[n - 1]!

const head = (date: ISODate): string => t('ib-orders-head', 'en', { name: NAME, ticker: SA, date, cycle: 1 })

/** The story's clock: New York wall time `hhmm` on `day` (the days fall in daylight time, UTC-4, where the kit's own clock is fixed to EST). */
function clock(http: HttpDeps, day: ISODate, hhmm: string): void {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCHours(h! + 4, m!)
  http.now = () => at
  http.today = () => day
}

/** The 04:30 job family at `hhmm` of `day`, stamping what it sends with the story's clock: its counts and the new messages about the ticker. */
async function morning(k: IbKit, http: HttpDeps, day: ISODate, hhmm = '04:30') {
  clock(http, day, hhmm)
  const before = k.texts().length
  const counts: any = await runIbMorning({ ...k.deps(day), now: () => http.now!() }, { kind: 'early' })
  return { counts, msgs: k.texts().slice(before) }
}

const dayRows = async (k: IbKit, day: ISODate): Promise<string[]> => (await k.log()).filter((e) => e.tradeDate === day).map((e) => e.kind).sort()

export async function checkIbSplitAmend(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(A(1))]: '10.00', [A(1)]: '10.00', [A(2)]: '3.40', [A(3)]: '3.45' }
  const splits: Record<string, { numerator: number; denominator: number }> = {}
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: SA, name: NAME, closes, highs: {}, pre: { [A(1)]: '10.00', [A(2)]: '5.02', [A(3)]: '3.42' }, splits, afterSplit: true })
  k.install()
  try {
    clock(http, A(1), '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: SA, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${SA} (20 splits, pool 2000.00, cost 0) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id
    const list = runList([{ id, name: NAME }])

    // ---- day 1: the first buy is sent and 100 shares are typed at 10.00
    const day1 = await morning(k, http, A(1))
    c.ok(day1.counts.sent === 1 && day1.msgs.length === 1 && day1.msgs[0]!.includes(head(A(1))), `day 1: the first buy is sent: ${JSON.stringify(day1.counts)}`)
    clock(http, A(1), '10:00')
    await k.book('buy', 100, '10.00', A(1))

    // ---- day 2, 04:30: the provider reports a 2-for-1 split dated the day
    splits[A(2)] = { numerator: 2, denominator: 1 }
    const day2 = await morning(k, http, A(2))
    const recorded = day2.msgs.filter((m) => m.startsWith(t('split-recorded-head', 'en', { ticker: SA, num: 2, den: 1, date: A(2) })))
    const orders = day2.msgs.filter((m) => m.includes(head(A(2))))
    c.ok(day2.counts.sent === 1 && day2.msgs.length === 2 && recorded.length === 1 && recorded[0]!.includes(t('split-recorded-ib', 'en', { list })) && orders.length === 1,
      `day 2, 04:30: the split is recorded and announced once, naming the run, and the orders go out: ${JSON.stringify(day2.counts)}`)
    const sentOn200 = await k.detail()
    c.ok(sentOn200.books.shares === 200 && sentOn200.sent === 'same' && same(await dayRows(k, A(2)), ['morning']) && /\b150\b/.test(orders[0]!),
      `the run page holds 200 shares as sent, and the take-profit row sells 150 of them: ${sentOn200.books.shares}`)

    // ---- day 2, 10:00: the provider says 3-for-1; the next close request amends the record
    clock(http, A(2), '10:00')
    splits[A(2)] = { numerator: 3, denominator: 1 }
    const before = k.texts().length
    const outcome = await fetchCloseOutcome({ ...k.deps(A(2)), now: () => http.now!() }, SA, A(2))
    const msgs = k.texts().slice(before)
    c.ok(outcome.checked?.closeDate === A(1) && !outcome.splitsPending, `a close request of ${A(2)} stores the close of ${A(1)} on the corrected basis`)
    const amended = msgs.filter((m) => m.startsWith(t('split-amended-head', 'en', { ticker: SA, num: 3, den: 1, date: A(2), oldNum: 2, oldDen: 1 })))
    const replaced = msgs.filter((m) => m.includes(head(A(2))))
    c.ok(msgs.length === 2 && amended.length === 1 && amended[0]!.includes(t('split-amended-ib', 'en', { num: 3, den: 1, list })), `exactly one notice names the corrected ratio and the run: ${JSON.stringify(msgs)}`)
    c.ok(replaced.length === 1 && replaced[0]!.includes('These replace the orders sent earlier today.') && /\b225\b/.test(replaced[0]!) && msgs[0] === amended[0], 'then exactly one orders message with the replace line, on 300 shares (the take-profit row sells 225)')
    const amendedPage = await k.detail()
    c.ok(amendedPage.books.shares === 300 && amendedPage.sent === 'same' && same(await dayRows(k, A(2)), ['morning', 'resend']), 'the run page holds 300 shares as sent, and the day has one resend row more')
    const stored = (await http.repos.priceSplitRepo.listForTicker(SA)).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`)
    c.ok(same(stored, [`${A(2)} 3:1 provider`]), 'the recorded split reads 3:1')
    c.ok(msgs[0] === renderSplitRecorded({
      ticker: SA, effectiveOn: A(2), numerator: 3, denominator: 1, replacedOwner: false, refreshed: true, amendedFrom: { numerator: 2, denominator: 1 },
      ib: [{ id, name: NAME }], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, older: [],
    }, 'en'), 'the notice is the spec\'s text')

    // ---- day 3: the day's orders, and nothing of the amendment
    await k.settle(A(2))
    const day3 = await morning(k, http, A(3))
    c.ok(day3.counts.sent === 1 && day3.msgs.length === 1 && day3.msgs[0]!.includes(head(A(3))) && !day3.msgs[0]!.includes('These replace the orders sent earlier today.') && same(await dayRows(k, A(2)), ['morning', 'resend']),
      `day 3: the 04:30 pass sends the day's orders only, and day 2 has no row more: ${JSON.stringify(day3.counts)}`)
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, `the run of ${SA} is closed`)
  } finally {
    k.restore()
  }
}
