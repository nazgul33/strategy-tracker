/**
 * An undelivered orders message, the eleventh Infinite Buying step of the operator e2e (G6): one run on a ticker of its own (IBDL: 20 splits, pool 2000.00,
 * cost 0) on one trading day after the corrected split step's last, through the real HTTP app and the real 04:30 job family, with every Telegram send
 * failing from 04:30 to 04:40. The closes: 10.00 the day before day 1 and on day 1; the pre-market price 10.00.
 *   04:30      the first buy is logged and sent to no chat: the pass counts it `sent`, the run page says `undelivered`, the row's delivery is `none`
 *   04:40      the web resend is answered 200 `{ sent: true, delivered: false }` (its row reaches no chat either); the page still says `undelivered`
 *   05:00      Telegram is back: the pass logs the day's plan as a `resend` row and sends it, one message with no replace line (nothing reached the owner
 *              before); the row's delivery is `telegram` and the page no longer says `undelivered`
 *   06:00      the pass has nothing to do and sends nothing
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { makeIbKit, px, row, SPLITS, usd, type IbKit } from './e2e-ib-kit'
import { A } from './e2e-ib-split-amend'
import { closeOthers } from './e2e-split-calendar-ib'

const DL = 'IBDL'
const NAME = 'E2E IBDL'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** The story's day: the one after the corrected split step's last. */
export const DAY: ISODate = nextTradingDay(A(3))

const head = (): string => t('ib-orders-head', 'en', { name: NAME, ticker: DL, date: DAY, cycle: 1 })

/** The first buy of the day on the pre-market price 10.00, as the catalog writes it: the main row at 11.00 and five ladder rows. */
const firstBuy = (): string => [
  head(),
  t('ib-mode', 'en', { mode: t('ib-day-first-buy', 'en') }),
  t('ib-t-line', 'en', { t: '0.000', splits: SPLITS }),
  t('ib-last-close', 'en', { price: px(usd('10.00')) }),
  t('ib-ref-premarket', 'en', { price: px(usd('10.00')) }),
  t('ib-books-flat', 'en', { cash: '$2000.00' }),
  row('buy', 'loc', 'main', 9, usd('11.00')),
  ...['10.00', '9.09', '8.33', '7.69', '7.14'].map((p) => row('buy', 'loc', 'ladder', 1, usd(p))),
].join('\n')

/** The story's clock: New York wall time `hhmm` on the day (it falls in daylight time, UTC-4, where the kit's own clock is fixed to EST). */
function clock(http: HttpDeps, hhmm: string): void {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(`${DAY}T00:00:00Z`)
  at.setUTCHours(h! + 4, m!)
  http.now = () => at
  http.today = () => DAY
}

/** The 04:30 job family at `hhmm`: its counts and the new messages about the ticker. */
async function pass(k: IbKit, http: HttpDeps, hhmm: string) {
  clock(http, hhmm)
  const before = k.texts().length
  const counts: any = await runIbMorning({ ...k.deps(DAY), now: () => http.now!() }, { kind: 'early' })
  return { counts, msgs: k.texts().slice(before) }
}

/** The day's log rows, oldest first, as `kind:delivery`. */
const dayRows = async (http: HttpDeps, id: number): Promise<string[]> => (await http.repos.ibDayLogRepo.listForDate(id, DAY)).map((r) => `${r.kind}:${r.delivery}`)

export async function checkIbDelivery(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(DAY)]: '10.00', [DAY]: '10.00' }
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: DL, name: NAME, closes, highs: {}, pre: { [DAY]: '10.00' }, splits: {} })
  k.install()
  try {
    clock(http, '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: DL, poolCents: 200_000, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${DL} (20 splits, pool 2000.00, cost 0) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id
    const id = k.state.id

    // ---- 04:30: every send fails
    k.failSends(true)
    const first = await pass(k, http, '04:30')
    c.ok(same(first.counts, { sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 }) && first.msgs.length === 0, `04:30 with Telegram down: the pass counts the run sent and no message went out: ${JSON.stringify(first.counts)}`)
    c.ok((await k.detail()).undelivered === true && same(await dayRows(http, id), ['morning:none']), 'the run page says the day\'s orders were logged but not delivered; the morning row\'s delivery is none')

    // ---- 04:40: the web resend reaches no chat either
    clock(http, '04:40')
    const httpBefore = k.httpSent.length
    const resent = await k.send('POST', `/ib/runs/${id}/resend`, {})
    const body = await jsonOf(resent)
    c.ok(resent.status === 200 && body.sent === true && body.delivered === false && typeof body.logId === 'number' && Object.keys(body).length === 3 && k.httpSent.length === httpBefore,
      `POST /resend with Telegram down -> 200 { logId, sent: true, delivered: false }: ${JSON.stringify(body)}`)
    c.ok((await k.detail()).undelivered === true && same(await dayRows(http, id), ['morning:none', 'resend:none']), 'the page still says undelivered, and the day has a resend row more, also delivered to no chat')

    // ---- 05:00: Telegram is back
    k.failSends(false)
    const retry = await pass(k, http, '05:00')
    c.ok(same(retry.counts, { sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 }) && retry.msgs.length === 1 && retry.msgs[0]!.includes(head()) && !retry.msgs[0]!.includes('These replace the orders sent earlier today.'),
      `05:00: the pass sends the day's orders again, one message with the orders head and no replace line: ${JSON.stringify(retry.counts)}`)
    c.ok(retry.msgs[0] === firstBuy(), `the message is the whole first-buy text of the day, the 04:30 plan unchanged: ${retry.msgs[0]}`)
    const rows = await dayRows(http, id)
    c.ok(same(rows, ['morning:none', 'resend:none', 'resend:telegram']) && (await k.detail()).undelivered === false, `the newest row is a resend row delivered by telegram and the run page no longer says undelivered: ${JSON.stringify(rows)}`)

    // ---- 06:00: nothing left to do
    const last = await pass(k, http, '06:00')
    c.ok(same(last.counts, { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }) && last.msgs.length === 0 && same(await dayRows(http, id), rows), `06:00: the pass sends nothing and writes no row: ${JSON.stringify(last.counts)}`)
    c.ok((await k.send('PATCH', `/ib/runs/${id}`, { status: 'closed' })).status === 200, `the run of ${DL} is closed`)
  } finally {
    k.restore()
  }
}
