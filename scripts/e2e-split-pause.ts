/**
 * The split pause story of the operator e2e, its last split step: one ticker (SPAL) with a mean reversion, a Value Rebalancing and an Infinite Buying
 * run, through the real HTTP app, the real jobs, split recorder and Telegram button handler, on a clock and a fake provider of the step's own
 * (December 2027, EST; the closes are 40.00 a share until the split is reported, and the price of Tuesday morning, 24.00, fits no split):
 *   Mon 13th   the three runs are set up: MR with 50 shares, VR with its cycle 1 and 100 shares, IB with 20 shares
 *   Tue 14th   04:30 IB sends its list, 07:30 the morning job plans MR's orders; 10:45 the provider reports a 2-for-1 split, which the recorder records:
 *              the three runs are paused, one message each with the orders to cancel; Resume of MR on the web is 409 `split-unanswered`;
 *              MR is answered on Telegram, VR on the web, IB resumed by its button: each gets one new list, IB's saying which list it replaces;
 *              the 11:00 IB pass sends nothing, and the log check of the IB day reads the voided list as stale and the new one as right
 *   Wed 15th   the 07:30 job sends no pause line
 */
import type { ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { splitOrderText, type OrderView } from '../packages/telegram/src/split-pause'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { makeSplitHoldActions } from '../apps/server/src/wire/split-hold-actions'
import { afterRecord, splitHooksOf } from '../apps/server/src/wire/split-hooks'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { etInstant, only, type Pool } from './e2e-price-bars-kit'
import type { Repos } from './e2e-split-holds'

const TICKER = 'SPAL'
const MON: ISODate = '2027-12-13'
const TUE: ISODate = '2027-12-14'
const WED: ISODate = '2027-12-15'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
interface Sent { text: string; buttons: string[] }
const orderText = (side: OrderView['side'], type: OrderView['type'], shares: number, price: bigint | string | null): string =>
  splitOrderText({ side, type, shares, price: price === null ? null : BigInt(price) }, 'en')

export async function checkSplitPause(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const clock = { day: MON, hms: '04:00:00' }
  const now = () => etInstant(clock.day, clock.hms)
  const today = () => clock.day
  const sends: Sent[] = []
  const replies: string[] = []
  let reported = false
  const deps: DayDeps = {
    ...dayDeps,
    repos: { ...dayDeps.repos, runRepo: only(dayDeps.repos.runRepo, (r) => r.ticker === TICKER), vrRunRepo: only(dayDeps.repos.vrRunRepo, (r) => r.ticker === TICKER), ibRunRepo: only(dayDeps.repos.ibRunRepo, (r) => r.ticker === TICKER) },
    today,
    now,
    send: async (_chat, text, extra) => {
      const keyboard = (extra as { reply_markup?: { inline_keyboard: { callback_data: string }[][] } } | undefined)?.reply_markup
      sends.push({ text, buttons: (keyboard?.inline_keyboard ?? []).flat().map((b) => b.callback_data) })
    },
    fetchLastClose: async () => ({ date: clock.day === WED ? TUE : clock.day === TUE ? MON : '2027-12-10', close: parseUsd(reported ? '20.00' : '40.00') }),
    persistClose: async (ticker, tradeDate, close) => { await repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate, close }]) },
    // Trades of the split's day are in the new terms before the split is reported: 24.00, 20 % over the halved close, which fits no split.
    fetchPriceOfToday: async () => ({ price: parseUsd(clock.day === MON ? '40.10' : clock.day === TUE ? '24.00' : '20.05'), at: Math.floor(now().getTime() / 1000) - 60, session: 'pre' }),
  }
  const split = { date: TUE, numerator: 2, denominator: 1 }
  deps.recordSplits = makeSplitRecorder({
    // the provider's answer once it knows the split: every stored day in the new terms, and the split
    fetchBars: async (ticker) => ({
      bars: (await repos.priceHistoryRepo.listForTicker(ticker)).map((r) => ({ date: r.tradeDate as ISODate, open: r.close / 2n, high: r.close / 2n, low: r.close / 2n, close: r.close / 2n })),
      splits: [split],
    }),
    repos, today, now, cycleStarts: cycleStartsOf(repos), onRecorded: afterRecord(() => deps),
  })
  const splitHooks = splitHooksOf(deps)
  const actions = makeSplitHoldActions({ repos, allowedChatIds: ['chat-1'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today, now, splitHooks })
  const at = (day: ISODate, hms: string) => { clock.day = day; clock.hms = hms }
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  const post = (path: string, body: unknown) => c.req('POST', path, body, c.token)
  const about = (from: number) => sends.slice(from).filter((s) => s.text.includes(TICKER))

  const was = { today: http.today, now: http.now, hooks: http.splitHooks }
  try {
    http.today = today
    http.now = now
    http.splitHooks = splitHooks

    // ---- Monday: the three runs
    const created = async (path: string, body: Record<string, unknown>) => {
      const res = await post(path, body)
      c.ok(res.status === 201, `POST /api${path} ${TICKER} -> 201`)
      return ((await jsonOf(res)) as { id: number }).id
    }
    const names = { mr: 'E2E pause MR', vr: 'E2E pause VR', ib: 'E2E pause IB' }
    const ib = await created('/ib/runs', { name: names.ib, ticker: TICKER, poolCents: 1_000_000, splits: 20, compounding: false, costPpm: 0 })
    at(MON, '04:30:00')
    await runIbMorning(deps, { kind: 'early' })
    at(MON, '07:30:00')
    const mr = await created('/mr/runs', {
      name: names.mr, ticker: TICKER, poolCents: 1_000_000, costPpm: 1_000,
      seed: { cashCents: 400_000, buckets: [{ shares: 25, buyPrice: '40.00', filledOn: '2027-12-08' }, { shares: 25, buyPrice: '40.00', filledOn: '2027-12-09' }] },
    })
    const vr = await created('/vr/runs', { name: names.vr, ticker: TICKER, cashCents: 800_000 })
    await runMorningPipeline(deps)
    c.ok((await post(`/vr/runs/${vr}/fills`, { side: 'buy', shares: 100, price: '40.00', fee: '0.50', filledOn: MON })).status === 201, 'VR: the opening buy of 100 shares @ 40.00 -> 201')
    at(MON, '10:00:00')
    c.ok((await post(`/ib/runs/${ib}/fills`, { side: 'buy', shares: 20, price: '40.00', filledOn: MON })).status === 201, 'IB: a typed buy of 20 shares @ 40.00 -> 201')
    await runMorningPipeline(deps)

    // ---- Tuesday: the orders of the morning, in the old terms
    at(TUE, '04:30:00')
    let mark = sends.length
    await runIbMorning(deps, { kind: 'early' })
    const ibHead = t('ib-orders-head', 'en', { name: names.ib, ticker: TICKER, date: TUE, cycle: 1 })
    c.ok(about(mark).length === 1 && about(mark)[0]!.text.startsWith(ibHead), `Tue 04:30: IB's list of the day goes out: ${JSON.stringify(about(mark).map((s) => s.text.slice(0, 60)))}`)
    const ibParts = (await repos.ibDayPlanRepo.forDates(ib, [TUE])).sort((a, b) => b.part.localeCompare(a.part))
    const ibOrders = ibParts.flatMap((p) => JSON.parse(p.ordersJson) as { side: 'buy' | 'sell'; type: 'loc' | 'limit'; shares: number; price: string }[])
    at(TUE, '07:30:00')
    await runMorningPipeline(deps)
    const mrOrders = (await repos.orderRepo.listForRun(mr, TUE)).filter((o) => o.status === 'open')
    const ladder = (await get(`/vr/runs/${vr}`)).ladder as Record<'buy' | 'sell', { shares: number; price: string }[]>
    c.ok(mrOrders.length >= 3 && ibOrders.length >= 2 && ladder.buy.length > 0 && ladder.sell.length > 0, `each run has orders out: MR ${mrOrders.length}, VR ${ladder.buy.length + ladder.sell.length}, IB ${ibOrders.length}`)

    // ---- Tuesday 10:45: the split is recorded: three runs paused, one message each
    at(TUE, '10:45:00')
    reported = true
    mark = sends.length
    const recorded = await deps.recordSplits(TICKER, [split])
    c.ok(recorded.recorded === 1 && recorded.pending === 0, `10:45: the recorder records the 2-for-1 split of ${TUE}`)
    const pause = (id: number, name: string, orders: string[], last: string, filled: 'split-pause-filled' | 'split-pause-filled-shot' = 'split-pause-filled-shot') => [
      t('split-pause-head', 'en', { ticker: TICKER, ratio: t('split-pause-ratio', 'en', { num: 2, den: 1 }), day: TUE, id, name }),
      t('split-pause-cancel', 'en', { orders: orders.join(', ') }), t(filled, 'en'), last,
    ].join('\n')
    const mrKind = { buy_loc: ['buy', 'loc'], sell_loc: ['sell', 'loc'], market_sell: ['sell', 'market'], stop_sell: ['sell', 'stop'] } as const
    const expected = [
      { text: pause(mr, names.mr, mrOrders.map((o) => orderText(mrKind[o.kind][0], mrKind[o.kind][1], o.shares, o.kind === 'market_sell' ? null : o.limitPrice)), t('split-pause-ask', 'en', { before: 50 })), buttons: [`sp:c:${mr}:${TUE}:0:100`, `sp:n:${mr}:${TUE}`] },
      { text: pause(vr, names.vr, (['buy', 'sell'] as const).flatMap((side) => ladder[side].map((r) => orderText(side, 'limit', r.shares, r.price))), t('split-pause-ask', 'en', { before: 100 })), buttons: [`sp:c:${vr}:${TUE}:0:200`, `sp:n:${vr}:${TUE}`] },
      { text: pause(ib, names.ib, ibOrders.map((o) => orderText(o.side, o.type, o.shares, o.price)), t('split-pause-ib-recorded', 'en', { shares: 40 }), 'split-pause-filled'), buttons: [`sp:r:${ib}:${TUE}`] },
    ]
    const notice = renderSplitRecorded({
      ticker: TICKER, effectiveOn: TUE, numerator: 2, denominator: 1, replacedOwner: false, refreshed: true, ib: [], ibAnswered: [], ibMismatch: [],
      held: [{ id: mr, name: names.mr }, { id: vr, name: names.vr }], paused: [{ id: ib, name: names.ib }], answerDiffers: [], nearOwnerSplit: null,
    }, 'en')
    const said = about(mark)
    c.ok(same(said.slice(0, 3), expected), `one message for each of the three runs: paused, what to cancel, and how to answer: ${JSON.stringify(said.slice(0, 3))}`)
    c.ok(said.length === 4 && said[3]!.text === notice, `then the record's notice, and nothing else: ${JSON.stringify(said.slice(3).map((s) => s.text))}`)
    const statuses = async () => Promise.all([`/mr/runs/${mr}`, `/vr/runs/${vr}`, `/ib/runs/${ib}`].map(async (path) => { const body = await get(path); const run = body.run ?? body; return `${run.status} ${run.pauseCause}` }))
    c.ok(same(await statuses(), ['paused split', 'paused split', 'paused split']), `all three are paused for the split: ${JSON.stringify(await statuses())}`)
    interface Listed { side: OrderView['side']; type: OrderView['type']; shares: number; price: string | null }
    const named = (orders: Listed[]) => orders.map((o) => orderText(o.side, o.type, o.shares, o.price)).join(', ')
    const views = [(await get(`/runs/${mr}/split`)).cancel, (await get(`/runs/${vr}/split`)).cancel, (await get(`/ib/runs/${ib}`)).dayCancel] as ({ orders: Listed[]; unreadable: boolean } | null)[]
    c.ok(views.every((v, i) => v !== null && !v.unreadable && expected[i]!.text.split('\n')[1] === t('split-pause-cancel', 'en', { orders: named(v.orders) })),
      `the page of each run names the orders its pause message named: ${JSON.stringify(views)}`)
    const early = await c.req('PATCH', `/mr/runs/${mr}`, { status: 'active' }, c.token)
    c.ok(early.status === 409 && (await jsonOf(early)).error === 'split-unanswered', `PATCH status active of the MR run -> 409 split-unanswered: ${early.status}`)

    // ---- MR on Telegram, VR on the web, IB by its button: one new list each
    at(TUE, '10:50:00')
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:c:${mr}:${TUE}:0:100`)
    const mrList = about(mark)
    c.ok(replies.length === 1 && mrList.length === 1 && mrList[0]!.text.includes('Sell  LOC') && mrList[0]!.text.includes(`Last close: 20.00 (${MON})`),
      `MR, [100 shares] on Telegram: one reply and one new list on the close in the new terms: ${JSON.stringify([replies, mrList.map((s) => s.text)])}`)
    c.ok(['bucket 1', 'bucket 2'].every((bucket) => mrList[0]!.text.includes(`Sell  LOC  50 sh  @ 20.05  → ${bucket}`)),
      `the new MR list sells the 100 shares, 50 a bucket, at the halved 20.05: ${JSON.stringify(mrList[0]!.text)}`)
    // stored times have whole seconds and a cycle is read through the answers created after it: the cycle is made an hour older
    await pool.query('UPDATE vr_cycles SET created_at = created_at - INTERVAL 1 HOUR WHERE run_id = ?', [vr])
    mark = sends.length
    const answered = await post(`/runs/${vr}/split-answers`, { effectiveOn: TUE, kind: 'confirmed', sharesBefore: 100, sharesAfter: 200, cashInLieuCents: 0 })
    const vrList = about(mark)
    c.ok(answered.status === 201 && vrList.length === 1 && vrList[0]!.text.includes('VR cycle 1'), `VR, answered on the web -> 201 and its cycle message is sent again: ${answered.status} ${JSON.stringify(vrList.map((s) => s.text.slice(0, 60)))}`)
    // The upper band of 4600.00 over 200 shares: over the old 100 the first sell rung would be 46.00.
    c.ok(vrList[0]!.text.includes('Shares: 200 ') && /Sell \d+ rungs, \d+ sh each:\n\$23\.00 /.test(vrList[0]!.text),
      `the new VR ladder counts 200 shares and starts selling at the halved 23.00: ${JSON.stringify(vrList[0]!.text)}`)
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:r:${ib}:${TUE}`)
    const ibList = about(mark)
    c.ok(replies.length === 2 && replies[1] === t('split-pause-resumed', 'en', { id: ib }) && ibList.length === 1 && ibList[0]!.text.startsWith(t('ib-again-head', 'en', { ticker: TICKER, id: ib, time: '04:30' })) && ibList[0]!.text.includes('They replace the list of'),
      `IB, [Resume]: one new list, which says that it replaces the one of 04:30: ${JSON.stringify([replies[1], ibList.map((s) => s.text.slice(0, 200))])}`)
    const replaced = (await get(`/ib/runs/${ib}`)).dayCancel as { orders: Listed[]; replacesAt: string | null; same: boolean } | null
    c.ok(replaced !== null && replaced.replacesAt === '04:30' && !replaced.same && ibList[0]!.text.split('\n')[1] === t('ib-again-cancel', 'en', { orders: named(replaced.orders) }),
      `the IB page then names the replaced list of 04:30 and the orders its head names: ${JSON.stringify(replaced)}`)
    c.ok(same(await statuses(), ['active null', 'active null', 'active null']), `all three run again: ${JSON.stringify(await statuses())}`)

    // ---- the later passes have nothing to add
    at(TUE, '11:00:00')
    mark = sends.length
    await runIbMorning(deps, { kind: 'retry' })
    c.ok(about(mark).length === 0, `Tue 11:00: the IB pass sends nothing: ${JSON.stringify(about(mark).map((s) => s.text.slice(0, 60)))}`)
    const lists = ((await get(`/ib/runs/${ib}/cycles/1/days/${TUE}`)).rows.filter((r: { kind: string }) => r.kind === 'morning') as { id: number }[]).sort((x, y) => x.id - y.id)
    const [first, second] = await Promise.all(lists.map((r) => get(`/ib/runs/${ib}/log/${r.id}/check`)))
    // The first list was planned on the books before the split, so it reads as stale; neither reads as a day that should not have been sent.
    c.ok(lists.length === 2 && second.same === true && first.same === false && same(first.fields.map((f: { field: string }) => f.field), ['shares', 'avg', 'starPrice', 'lastClose']),
      `the log check of the IB day: the voided list is stale in the share figures only, the new one answers same: ${JSON.stringify([first.fields, second.fields])}`)
    at(WED, '07:30:00')
    mark = sends.length
    c.ok((await runMorningPipeline(deps)) === 'sent' && about(mark).length > 0 && about(mark).every((s) => !/paused/i.test(s.text)),
      `Wed 07:30: the morning job runs and sends no pause line: ${JSON.stringify(about(mark).map((s) => s.text.slice(0, 60)))}`)
  } finally {
    http.today = was.today
    http.now = was.now
    http.splitHooks = was.hooks
  }
}
