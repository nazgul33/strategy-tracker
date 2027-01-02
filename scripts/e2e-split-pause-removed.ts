/**
 * The split pause story of a split he entered and then removed (SPOW, Tue 28 December 2027): two IB runs and an MR run on one ticker. At 08:00
 * he enters a 2-for-1 on the first IB run, which the price of the day does not fit: that run gets no list, the other IB run and MR are paused;
 * he resumes the one and answers the other. At 11:00 he takes back the entry's answer and removes the split: the runs that counted it are
 * paused and told what they count now, and the run he removed it on gets its list. Their Resume buttons let them go on.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitHoldAnswer } from '../packages/telegram/src/split-holds'
import type { HttpDeps } from '../apps/server/src/http/app'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import type { Pool } from './e2e-price-bars-kit'
import type { Repos } from './e2e-split-holds'
import { lines, same, splitHead, splitStory } from './e2e-split-pause-kit'

const TICKER = 'SPOW'
const MON: ISODate = '2027-12-27'
const TUE: ISODate = '2027-12-28'

export async function checkSplitRemoved(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const story = splitStory(c, dayDeps, http, repos, pool, TICKER, MON)
  const { deps, provider, sends, replies, actions, post, get, at, about } = story

  await story.run(async () => {
    const names = { own: 'E2E owner IB', other: 'E2E other IB', mr: 'E2E owner MR' }
    at(MON, '10:00:00')
    const own = await story.ib(names.own)
    const other = await story.ib(names.other)
    for (const id of [own, other]) c.ok((await post(`/ib/runs/${id}/fills`, { side: 'buy', shares: 20, price: '40.00', filledOn: MON })).status === 201, `${TICKER}: a typed buy of 20 shares @ 40.00 -> 201`)
    const mr = await story.mr(names.mr, '2027-12-22', '2027-12-23')
    await runMorningPipeline(deps)
    const paths = [`/ib/runs/${own}`, `/ib/runs/${other}`, `/mr/runs/${mr}`]
    const counts = async () => [(await get(paths[0]!)).books.shares, (await get(paths[1]!)).books.shares, await story.mrShares(mr)]
    const ids = [own, other, mr]
    // what the entry's answer and MR's answer are stored in
    const answers = ['ib_corrections', 'run_split_answers', 'mr_runs']
    const unanswered = await story.books(ids, answers)

    // ---- 08:00: he enters the split; the price of the day is still near Monday's close
    at(TUE, '08:00:00')
    let mark = sends.length
    const entered = await post(paths[0] + '/splits', { effectiveOn: TUE, ratioNum: 2, ratioDen: 1 })
    const entry = (await jsonOf(entered)) as { id: number }
    const expected = [
      { text: lines(splitHead(TICKER, TUE, mr, names.mr), t('split-pause-ask', 'en', { before: 50 })), buttons: [`sp:c:${mr}:${TUE}:0:100`, `sp:n:${mr}:${TUE}`] },
      { text: lines(splitHead(TICKER, TUE, other, names.other), t('split-pause-ib-recorded', 'en', { shares: 40 })), buttons: [`sp:r:${other}:${TUE}`] },
    ]
    c.ok(entered.status === 201 && same(about(mark), expected), `the split entered on the first IB run -> 201, and the other runs are paused: ${entered.status} ${JSON.stringify(about(mark))}`)
    c.ok(same(await story.statuses(paths), ['active null', 'paused split', 'paused split']) && (await story.books(ids, answers)) === unanswered,
      `the run he entered it on is not paused, and the pause changed no run's books: ${JSON.stringify(await story.statuses(paths))}`)
    mark = sends.length
    await runIbMorning(deps, { kind: 'retry' })
    const noList = t('ib-no-orders-old-price', 'en', {
      name: names.own, ticker: TICKER, date: TUE, before: '20.00', after: '40.10', next: t('ib-old-price-again', 'en', { until: '15:00' }),
    })
    c.ok(same(about(mark).map((s) => s.text), [noList]), `and it gets no list on a price that does not fit: ${JSON.stringify(about(mark).map((s) => s.text))}`)
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:r:${other}:${TUE}`)
    await actions.onSplitHold('chat-1', `sp:c:${mr}:${TUE}:0:100`)
    const answered = renderSplitHoldAnswer({
      kind: 'confirmed', strategy: 'MR', runId: mr, name: names.mr, ticker: TICKER, effectiveOn: TUE, numerator: 2, denominator: 1,
      sharesBefore: 50, sharesAfter: 100, cashInLieuCents: 0,
    }, 'en')
    c.ok(same(replies, [lines(t('split-pause-resumed', 'en', { id: other }), t('today-blocked', 'en')), answered]), `the other IB run is resumed and MR answered: ${JSON.stringify(replies)}`)
    c.ok(same(await story.statuses(paths), ['active null', 'active null', 'active null']) && same(await counts(), [40, 40, [50, 50]]), `all three count the split: ${JSON.stringify(await counts())}`)
    const mrOrders = await story.mrOut(mr, TUE)

    // ---- 11:00: he takes back the entry's answer and removes the split
    at(TUE, '11:00:00')
    c.ok((await c.req('DELETE', `${paths[0]}/corrections/${entry.id}`, undefined, c.token)).status === 204, 'the answer the entry stored is taken back -> 204')
    const books = await story.books(ids)
    mark = sends.length
    const removed = await c.req('DELETE', `${paths[0]}/splits/${TUE}`, undefined, c.token)
    // the messages of a removal do not name the ticker
    const said = sends.slice(mark)
    const plain = (id: number, name: string) => t('split-pause-head-plain', 'en', { id, name })
    const toMr = {
      text: lines(plain(mr, names.mr), t('split-pause-cancel', 'en', { orders: mrOrders.join(', ') }), t('split-pause-filled', 'en'), t('split-pause-removed-answered', 'en', { day: TUE, shares: 100 })),
      buttons: [`sp:r:${mr}:${TUE}`],
    }
    const toOther = { text: lines(plain(other, names.other), t('split-pause-removed-ib', 'en', { day: TUE, before: 40, shares: 20 })), buttons: [`sp:r:${other}:${TUE}`] }
    c.ok(removed.status === 204 && mrOrders.length >= 3 && same(said.slice(0, 2), [toMr, toOther]),
      `the split removed -> 204, and each run that counted it is paused and told: ${removed.status} ${JSON.stringify(said.slice(0, 2))}`)
    c.ok(said.length === 3 && said[2]!.text.startsWith(t('ib-orders-head', 'en', { name: names.own, ticker: TICKER, date: TUE, cycle: 1 })) && said[2]!.text.includes('Last close: $40.00'),
      `the run he removed it on gets its list on the true price: ${JSON.stringify(said.slice(2).map((s) => s.text.slice(0, 200)))}`)
    c.ok(same(await story.statuses(paths), ['active null', 'paused split', 'paused split']) && same(await counts(), [20, 20, [50, 50]]) && (await story.books(ids)) === books,
      `the removal changes no stored book: the IB runs count 20 again, MR's answer stands: ${JSON.stringify(await counts())}`)

    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:r:${other}:${TUE}`)
    await actions.onSplitHold('chat-1', `sp:r:${mr}:${TUE}`)
    c.ok(same(await story.statuses(paths), ['active null', 'active null', 'active null']) && about(mark).length === 2,
      `[Resume] on each: both go on and get their lists: ${JSON.stringify([replies.slice(2), about(mark).map((s) => s.text.slice(0, 80))])}`)
    c.ok((await story.books(ids, answers)) === unanswered, 'from start to end, only the answers changed what is stored of the three runs')
  })
}
