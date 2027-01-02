/**
 * The split pause story of a price jump with no record (SPJP, December 2027): an MR, a VR and an IB run on one ticker. Thu 23rd the price of
 * the day comes late, at 08:00, and is half of Wednesday's close: all three are paused, the MR orders of the morning and the VR ladder are to be
 * cancelled, and IB, which had no price until then, has nothing out. He answers MR "No split" on Telegram and VR with figures on the web;
 * IB's Resume is refused until he answers it "no split" on its page. Each answer lets its run go on.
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
import { lines, same, splitStory } from './e2e-split-pause-kit'

const TICKER = 'SPJP'
const WED: ISODate = '2027-12-22'
const THU: ISODate = '2027-12-23'

export async function checkSplitJump(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const story = splitStory(c, dayDeps, http, repos, pool, TICKER, WED)
  const { deps, provider, sends, replies, actions, post, get, at, about } = story

  await story.run(async () => {
    const names = { ib: 'E2E jump IB', mr: 'E2E jump MR', vr: 'E2E jump VR' }
    at(WED, '10:00:00')
    const ib = await story.ib(names.ib)
    c.ok((await post(`/ib/runs/${ib}/fills`, { side: 'buy', shares: 20, price: '40.00', filledOn: WED })).status === 201, `${TICKER}: a typed buy of 20 shares @ 40.00 -> 201`)
    const mr = await story.mr(names.mr, '2027-12-20', '2027-12-21')
    const vr = await story.created('/vr/runs', { name: names.vr, ticker: TICKER, cashCents: 800_000 })
    await runMorningPipeline(deps)
    c.ok((await post(`/vr/runs/${vr}/fills`, { side: 'buy', shares: 100, price: '40.00', fee: '0.50', filledOn: WED })).status === 201, 'VR: the opening buy of 100 shares @ 40.00 -> 201')
    await runMorningPipeline(deps)
    const paths = [`/mr/runs/${mr}`, `/vr/runs/${vr}`, `/ib/runs/${ib}`]

    // ---- Thursday: no price yet at 04:30, MR's orders at 07:30, and at 08:00 a price at half of Wednesday's close
    at(THU, '04:30:00')
    provider.price = null
    let mark = sends.length
    await runIbMorning(deps, { kind: 'early' })
    c.ok(about(mark).length === 1 && (await repos.ibDayPlanRepo.forDates(ib, [THU])).length === 0, `04:30: IB waits for a price: ${JSON.stringify(about(mark).map((s) => s.text))}`)
    at(THU, '07:30:00')
    await runMorningPipeline(deps)
    const mrOrders = await story.mrOut(mr, THU)
    const rungs = await story.vrOut(vr)
    c.ok(mrOrders.length >= 3 && rungs.length >= 2, `MR has ${mrOrders.length} orders out, VR ${rungs.length} rungs`)
    // stored times have whole seconds and a cycle is read through the answers created after it: the cycle is made an hour older
    await pool.query('UPDATE vr_cycles SET created_at = created_at - INTERVAL 1 HOUR WHERE run_id = ?', [vr])
    const books = await story.books([ib, mr, vr])
    // an answer is what these two tables hold
    const answers = ['ib_corrections', 'run_split_answers']
    const unanswered = await story.books([ib, mr, vr], answers)
    at(THU, '08:00:00')
    provider.price = '20.05'
    mark = sends.length
    await runIbMorning(deps, { kind: 'retry' })
    const head = (id: number, name: string) => t('split-pause-head-jump', 'en', {
      ticker: TICKER, before: '40.00', beforeOn: WED, after: '20.05', afterOn: `${THU}, 07:59`, ratio: t('split-pause-ratio', 'en', { num: 2, den: 1 }), id, name,
    })
    const cancel = (id: number, name: string, orders: string[]) => ({
      text: lines(head(id, name), t('split-pause-cancel', 'en', { orders: orders.join(', ') }), t('split-pause-filled-shot', 'en'), t('split-pause-ask-no-ratio', 'en')),
      buttons: [`sp:n:${id}:${THU}`],
    })
    const expected = [cancel(mr, names.mr, mrOrders), cancel(vr, names.vr, rungs), { text: lines(head(ib, names.ib), t('split-pause-ib-enter', 'en')), buttons: [] }]
    c.ok(same(about(mark), expected), `08:00, one message for each run, MR's and VR's with what to cancel: ${JSON.stringify(about(mark))}`)
    const events = (await Promise.all([mr, vr, ib].map((id) => repos.splitEventRepo.listForRun(id)))).flat()
    c.ok(same(events.map((e) => e.found), ['jump', 'jump', 'jump']) && same(await story.statuses(paths), ['paused split', 'paused split', 'paused split']),
      `all three are paused for the jump: ${JSON.stringify(await story.statuses(paths))}`)
    const early = await c.req('PATCH', `/ib/runs/${ib}`, { status: 'active' }, c.token)
    c.ok(early.status === 409 && (await jsonOf(early)).error === 'split-unanswered' && (await story.books([ib, mr, vr])) === books,
      `IB, Resume before an answer -> 409 split-unanswered, and the pause left every run's books as they were: ${early.status}`)

    // ---- "No split" on MR, figures on VR, "no split" on IB's page
    at(THU, '08:05:00')
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:n:${mr}:${THU}`)
    const none = renderSplitHoldAnswer({
      kind: 'none', strategy: 'MR', runId: mr, name: names.mr, ticker: TICKER, effectiveOn: THU, numerator: null, denominator: null,
      sharesBefore: 50, sharesAfter: null, cashInLieuCents: 0,
    }, 'en')
    const mrList = about(mark)
    c.ok(same(replies, [none]) && mrList.length === 1 && mrList[0]!.text.startsWith(t('today-same', 'en')) && mrList[0]!.text.includes('Sell  LOC  25 sh  @ 40.09'),
      `MR, [No split] on Telegram: it goes on, and its list is the one it had: ${JSON.stringify([replies, mrList.map((s) => s.text)])}`)
    c.ok(same(await story.statuses(paths), ['active null', 'paused split', 'paused split']) && same(await story.mrShares(mr), [25, 25]), 'MR alone goes on, with its 50 shares')
    mark = sends.length
    const answered = await post(`/runs/${vr}/split-answers`, { effectiveOn: THU, kind: 'edited', numerator: 2, denominator: 1, sharesBefore: 100, sharesAfter: 200, cashInLieuCents: 0 })
    const vrList = about(mark)
    c.ok(answered.status === 201 && vrList.length === 1 && vrList[0]!.text.includes('Shares: 200 ') && /Sell \d+ rungs, \d+ sh each:\n\$23\.00 /.test(vrList[0]!.text),
      `VR, 200 shares on the web -> 201 and its ladder on the new count: ${answered.status} ${JSON.stringify(vrList.map((s) => s.text))}`)
    mark = sends.length
    const denied = await post(`/ib/runs/${ib}/corrections`, { kind: 'none', effectiveOn: THU })
    const ibList = about(mark)
    c.ok(denied.status === 201 && ibList.length === 1 && ibList[0]!.text.startsWith(t('ib-orders-head', 'en', { name: names.ib, ticker: TICKER, date: THU, cycle: 1 }))
      && ibList[0]!.text.includes('Last close: $40.00'), `IB, "no split" on its page -> 201 and its list on the old count: ${denied.status} ${JSON.stringify(ibList.map((s) => s.text.slice(0, 200)))}`)
    c.ok(same(await story.statuses(paths), ['active null', 'active null', 'active null']) && (await get(`/ib/runs/${ib}`)).books.shares === 20, 'all three run again, IB with its 20 shares')
    c.ok((await story.books([ib, mr, vr], answers)) === unanswered, 'the answers are stored, and no run\'s fills, cash or cycle changed with them')
    at(THU, '08:30:00')
    mark = sends.length
    await runIbMorning(deps, { kind: 'retry' })
    c.ok(about(mark).length === 0, `08:30: the next pass says nothing more: ${JSON.stringify(about(mark).map((s) => s.text.slice(0, 60)))}`)
  })
}
