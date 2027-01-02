/**
 * Two split pause stories of an Infinite Buying run whose list comes late:
 *   SPST (December 2027, Thu 16th to Fri 17th): a split is recorded before the morning, he resumes, and the price of the day is still on the old
 *        share count: no list and one message; the source right at a later pass: the list, headed by why it is late
 *   SPPD (Mon 20th to Tue 21st), with an MR run beside it: the provider reports a split whose new prices cannot be read, so it is pending; the
 *        pass of its day pauses both; he answers MR and cannot resume IB; the retry records it, and each run gets its orders
 */
import type { ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitHoldAnswer } from '../packages/telegram/src/split-holds'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import type { E2eCtx } from './e2e-ctx'
import { etInstant, type Pool } from './e2e-price-bars-kit'
import type { Repos } from './e2e-split-holds'
import { lines, same, splitHead, splitStory } from './e2e-split-pause-kit'

export async function checkSplitOldPrice(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const TICKER = 'SPST'
  const THU: ISODate = '2027-12-16'
  const FRI: ISODate = '2027-12-17'
  const story = splitStory(c, dayDeps, http, repos, pool, TICKER, THU)
  const { deps, provider, sends, replies, actions, post, at, about } = story
  const split = { date: FRI, numerator: 2, denominator: 1 }
  const pass = async (hms: string, kind: 'early' | 'retry' = 'early') => {
    at(FRI, hms)
    const mark = sends.length
    await runIbMorning(deps, { kind })
    return about(mark)
  }

  await story.run(async () => {
    const name = 'E2E stale IB'
    at(THU, '10:00:00')
    const ib = await story.ib(name)
    c.ok((await post(`/ib/runs/${ib}/fills`, { side: 'buy', shares: 20, price: '40.00', filledOn: THU })).status === 201, `${TICKER}: a typed buy of 20 shares @ 40.00 -> 201`)
    const books = await story.books([ib])

    at(FRI, '04:00:00')
    Object.assign(provider, { close: '20.00', listed: split })
    let mark = sends.length
    await deps.recordSplits!(TICKER, [split])
    const notice = renderSplitRecorded({
      ticker: TICKER, effectiveOn: FRI, numerator: 2, denominator: 1, replacedOwner: false, refreshed: false, ib: [], ibAnswered: [], ibMismatch: [],
      held: [], paused: [{ id: ib, name }], answerDiffers: [], nearOwnerSplit: null,
    }, 'en')
    const paused = { text: lines(splitHead(TICKER, FRI, ib, name), t('split-pause-ib-recorded', 'en', { shares: 40 })), buttons: [`sp:r:${ib}:${FRI}`] }
    c.ok(same(about(mark), [paused, { text: notice, buttons: [] }]), `${TICKER} 04:00: the record pauses the run: ${JSON.stringify(about(mark))}`)
    at(FRI, '04:15:00')
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:r:${ib}:${FRI}`)
    c.ok(same(replies, [lines(t('split-pause-resumed', 'en', { id: ib }), t('today-before-morning', 'en'))]) && about(mark).length === 0,
      `[Resume] before the morning: it goes on, the orders come with the morning job: ${JSON.stringify(replies)}`)

    // the price of the day is still the one of before the split
    const blocked = await pass('04:30:00')
    const why = t('ib-no-orders-old-price', 'en', {
      name, ticker: TICKER, date: FRI, before: '20.00', after: '40.10', next: t('ib-old-price-again', 'en', { until: '15:00' }),
    })
    c.ok(same(blocked.map((s) => s.text), [why]) && (await repos.ibDayPlanRepo.forDates(ib, [FRI])).length === 0,
      `04:30, the price on the old share count: no list, and why: ${JSON.stringify(blocked.map((s) => s.text))}`)
    const again = await pass('05:00:00')
    c.ok(again.length === 0, `05:00, still old: nothing more is said: ${JSON.stringify(again)}`)
    provider.price = '20.05'
    const late = await pass('06:00:00')
    const text = late[0]?.text.split('\n') ?? []
    c.ok(late.length === 1 && text[0] === t('ib-late-old-price', 'en', { before: '$40.10', after: '$20.05' })
      && text.includes(t('ib-orders-head', 'en', { name, ticker: TICKER, date: FRI, cycle: 1 })) && (await repos.ibDayPlanRepo.forDates(ib, [FRI])).length === 2,
      `06:00, the source right: the day's list, headed by why it is late: ${JSON.stringify(late.map((s) => s.text.slice(0, 300)))}`)
    c.ok((await pass('07:00:00', 'retry')).length === 0, '07:00: the next pass sends nothing')
    c.ok(same(await story.statuses([`/ib/runs/${ib}`]), ['active null']) && (await story.books([ib])) === books,
      `${TICKER}: the run goes on and its stored books are as before the split`)
  })
}

export async function checkSplitPending(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, pool: Pool): Promise<void> {
  const TICKER = 'SPPD'
  const MON: ISODate = '2027-12-20'
  const TUE: ISODate = '2027-12-21'
  const story = splitStory(c, dayDeps, http, repos, pool, TICKER, MON)
  const { deps, provider, sends, replies, actions, post, at, about } = story
  const split = { date: TUE, numerator: 2, denominator: 1 }

  await story.run(async () => {
    const names = { ib: 'E2E pending IB', mr: 'E2E pending MR' }
    at(MON, '10:00:00')
    const ib = await story.ib(names.ib)
    c.ok((await post(`/ib/runs/${ib}/fills`, { side: 'buy', shares: 20, price: '40.00', filledOn: MON })).status === 201, `${TICKER}: a typed buy of 20 shares @ 40.00 -> 201`)
    const mr = await story.mr(names.mr, '2027-12-15', '2027-12-16')
    await runMorningPipeline(deps)
    const books = await story.books([ib, mr])
    const ibBooks = await story.books([ib])
    const paths = [`/ib/runs/${ib}`, `/mr/runs/${mr}`]
    const found = async () => (await Promise.all([ib, mr].map((id) => repos.splitEventRepo.listForRun(id)))).flat().map((e) => e.found)

    at(TUE, '04:00:00')
    Object.assign(provider, { price: '20.05', listed: split, refreshFails: true })
    let mark = sends.length
    const held = await deps.recordSplits!(TICKER, [split])
    c.ok(held.recorded === 0 && held.pending === 1 && about(mark).length === 0, `${TICKER} 04:00: the new prices cannot be read, the split is pending: ${JSON.stringify(held)}`)
    at(TUE, '04:30:00')
    await runIbMorning(deps, { kind: 'early' })
    const expected = [
      { text: lines(splitHead(TICKER, TUE, mr, names.mr), t('split-pause-ask', 'en', { before: 50 })), buttons: [`sp:c:${mr}:${TUE}:0:100`, `sp:n:${mr}:${TUE}`] },
      { text: lines(splitHead(TICKER, TUE, ib, names.ib), t('split-pause-ib-enter', 'en')), buttons: [] },
    ]
    c.ok(same(about(mark), expected), `04:30, the pending split's day: one message for each run: ${JSON.stringify(about(mark))}`)
    c.ok(same(await found(), ['pending', 'pending']) && same(await story.statuses(paths), ['paused split', 'paused split']), 'both are paused for the pending split')
    at(TUE, '07:30:00')
    mark = sends.length
    await runMorningPipeline(deps)
    c.ok(about(mark).length === 0 && (await story.mrOut(mr, TUE)).length === 0 && (await story.books([ib, mr])) === books,
      `07:30: nothing is planned or said again, and the books are unchanged: ${JSON.stringify(about(mark))}`)

    at(TUE, '08:00:00')
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:c:${mr}:${TUE}:0:100`)
    await actions.onSplitHold('chat-1', `sp:r:${ib}:${TUE}`)
    const answered = renderSplitHoldAnswer({
      kind: 'confirmed', strategy: 'MR', runId: mr, name: names.mr, ticker: TICKER, effectiveOn: TUE, numerator: 2, denominator: 1,
      sharesBefore: 50, sharesAfter: 100, cashInLieuCents: 0,
    }, 'en')
    c.ok(same(replies, [lines(answered, t('today-prices-pending', 'en', { ticker: TICKER })), t('split-pause-refused', 'en', { ticker: TICKER, day: TUE })]) && about(mark).length === 0,
      `MR answered, its orders wait for the prices; IB's [Resume] is refused: ${JSON.stringify(replies)}`)
    c.ok(same(await story.statuses(paths), ['paused split', 'active null']) && same(await story.mrShares(mr), [50, 50]), `MR goes on with 100 shares, IB stays paused: ${JSON.stringify(await story.statuses(paths))}`)

    at(TUE, '09:00:00')
    Object.assign(provider, { close: '20.00', refreshFails: false })
    // the retry waits an hour from the last try, which the database stamps with the machine's time
    await pool.query('UPDATE price_split_pending SET last_tried_at = FROM_UNIXTIME(?) WHERE ticker = ?', [etInstant(TUE, '04:00:00').getTime() / 1000, TICKER])
    mark = sends.length
    const recorded = await deps.recordSplits!(TICKER, [])
    const said = about(mark)
    const now = { text: lines(splitHead(TICKER, TUE, ib, names.ib), t('split-pause-now-recorded', 'en', { ticker: TICKER })), buttons: [`sp:r:${ib}:${TUE}`] }
    c.ok(recorded.recorded === 1 && recorded.pending === 0 && said.length === 3 && same(said[0], now), `09:00, the retry records it: IB is told: ${JSON.stringify(said.slice(0, 2))}`)
    c.ok(said[2]!.text.includes('Last close: 20.00') && said[2]!.text.includes('Sell  LOC  50 sh  @ 20.05'), `and MR gets its list in the new terms: ${JSON.stringify(said[2]!.text)}`)
    mark = sends.length
    await actions.onSplitHold('chat-1', `sp:r:${ib}:${TUE}`)
    c.ok(replies[2] === t('split-pause-resumed', 'en', { id: ib }) && about(mark).length === 1
      && about(mark)[0]!.text.startsWith(t('ib-orders-head', 'en', { name: names.ib, ticker: TICKER, date: TUE, cycle: 1 })),
      `IB, [Resume]: the day's list goes out: ${JSON.stringify(about(mark).map((s) => s.text.slice(0, 80)))}`)
    c.ok(same(await story.statuses(paths), ['active null', 'active null']) && (await story.books([ib])) === ibBooks,
      `${TICKER}: both go on, and IB's stored books are as before the split`)
  })
}
