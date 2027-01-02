/**
 * The Value Rebalancing split hold story (G15, called by e2e-split-holds.ts, after the mean reversion story): SHVR opens cycle 1 on Tuesday 2027-12-07
 * with 100 shares bought at 40.00; on Friday 2027-12-10 the provider reports a 4-for-1 split, which the recorder records at 10:00 with a refresh of the
 * stored closes (the run's ticker is no IB run's, so the notice has nothing else to say).
 *   Fri 10:00  recorded: the run is paused at once (one message: paused, the rungs to cancel and the question with the pre-fill 400 shares; the notice
 *              names the paused run), the morning job says nothing more of it and opens no cycle step, a sell dated Friday is refused `split-held`
 *   Fri 10:10  web "edit figures" (400 shares, no cash): the cycle message is sent again with the lots times 4 and the rung prices a quarter; a sell of
 *              40 books; the answer cannot be taken back (`split-answer-used`)
 */
import type { ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { runList } from '../packages/telegram/src/splits'
import { splitOrderText } from '../packages/telegram/src/split-pause'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import { runMorningPipeline } from '../apps/server/src/pipeline/day'
import { makeSplitPauseStart } from '../apps/server/src/pipeline/split-recorded'
import { inOrder } from '../apps/server/src/wire/ib-after-split'
import { makeSplitNotice } from '../apps/server/src/wire/split-notice'
import { jsonOf } from './e2e-ctx'
import type { HoldKit } from './e2e-split-holds'

const TUE: ISODate = '2027-12-07'
const FRI: ISODate = '2027-12-10'
const NAME = 'E2E split VR'

export async function vrSplitHold(k: HoldKit): Promise<void> {
  const { c, repos, deps, sends } = k
  const get = async (path: string) => jsonOf(await c.req('GET', path, undefined, c.token))
  const post = (path: string, body: unknown) => c.req('POST', path, body, c.token)
  k.live.add('SHVR')
  k.closes.SHVR = parseUsd('40.00')
  const mentions = (from: number) => sends.slice(from).filter((s) => s.text.includes('SHVR'))

  // ---- cycle 1: 100 shares bought at 40.00 (half of 8000.00 is the target value)
  k.at(TUE, '07:30:00')
  const created = await post('/vr/runs', { name: NAME, ticker: 'SHVR', cashCents: 800_000 })
  c.ok(created.status === 201, 'POST /api/vr/runs SHVR (cash 8000.00) -> 201')
  const id = ((await jsonOf(created)) as { id: number }).id
  await runMorningPipeline(deps)
  const opening = await post(`/vr/runs/${id}/fills`, { side: 'buy', shares: 100, price: '40.00', fee: '0.50', filledOn: TUE })
  c.ok(opening.status === 201, 'the opening buy of 100 shares @ 40.00 -> 201')
  const mark = sends.length
  await runMorningPipeline(deps)
  const before = await get(`/vr/runs/${id}`)
  const cy = before.cycle
  c.ok(cy?.seq === 1 && cy.openShares === 100 && before.books.shares === 100 && mentions(mark).length === 1 && mentions(mark)[0]!.text.includes('VR cycle 1'),
    `cycle 1 opens with 100 shares (lots ${cy?.buyLot} and ${cy?.sellLot}) and its message is sent once`)

  // ---- Friday 10:00: the recorder records the 4-for-1 split, the run is held at once
  k.at(FRI, '10:00:00')
  k.closes.SHVR = parseUsd('10.00')
  const reported = { date: FRI, numerator: 4, denominator: 1 }
  const recorder = makeSplitRecorder({
    // the provider's answer: every stored day in the new terms, and the split
    fetchBars: async (ticker) => ({
      bars: (await repos.priceHistoryRepo.listForTicker(ticker)).map((r) => ({ date: r.tradeDate as ISODate, open: r.close / 4n, high: r.close / 4n, low: r.close / 4n, close: r.close / 4n })),
      splits: [reported],
    }),
    repos, today: deps.today, now: deps.now, cycleStarts: async () => [],
    onRecorded: inOrder('[splits] what follows a recorded split failed:', [
      makeSplitPauseStart(deps),
      makeSplitNotice({ repos, allowedChatIds: ['chat-1'], lang: 'en', now: deps.now, send: async (_chat, text) => { sends.push({ text }) } }),
    ]),
  })
  const start = sends.length
  const recorded = await recorder('SHVR', [reported])
  c.ok(recorded.recorded === 1 && recorded.pending === 0 && (await repos.priceSplitRepo.listForTicker('SHVR')).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`).join() === `${FRI} 4:1 provider`,
    `the recorder records the provider's 4:1 split of ${FRI}`)
  const said = mentions(start)
  const rungs = (['buy', 'sell'] as const).flatMap((side) => (before.ladder[side] as { shares: number; price: string }[]).map((r) => splitOrderText({ side, type: 'limit', shares: r.shares, price: BigInt(r.price) }, 'en')))
  const question = [
    t('split-pause-head', 'en', { ticker: 'SHVR', ratio: t('split-pause-ratio', 'en', { num: 4, den: 1 }), day: FRI, id, name: NAME }),
    t('split-pause-cancel', 'en', { orders: rungs.join(', ') }), t('split-pause-filled-shot', 'en'), t('split-pause-ask', 'en', { before: 100 }),
  ].join('\n')
  c.ok(said.length === 2 && said[0]!.text === question && JSON.stringify((said[0]!.extra as any)?.reply_markup?.inline_keyboard).includes(`sp:c:${id}:${FRI}:0:400`) && said[1]!.text.includes(t('split-recorded-paused-answer', 'en', { list: runList([{ id, name: NAME }]) })),
    `the run is paused and asked at once (400 shares from 100, no cash, the rungs to cancel), then the notice names it: ${JSON.stringify(said.map((s) => s.text.slice(0, 60)))}`)
  const split = await get(`/runs/${id}/split`)
  c.ok(split.hold?.effectiveOn === FRI && split.hold.source === 'provider' && split.hold.recorded === true && JSON.stringify(split.prefill) === JSON.stringify({ sharesBefore: 100, close: { price: '100000', terms: 'new' }, sharesAfter: 400, cashInLieuCents: 0 }),
    `GET /api/runs/:id/split: held for ${FRI}, the pre-fill 100 -> 400 shares: ${JSON.stringify(split.prefill)}`)
  const quiet = sends.length
  await runMorningPipeline(deps)
  const held = mentions(quiet)
  c.ok(held.length === 0 && (await get(`/vr/runs/${id}`)).cycle.seq === 1,
    `the morning job opens no cycle step and says nothing more of the run that day: ${JSON.stringify(held.map((s) => s.text.slice(0, 60)))}`)
  const refused = await post(`/vr/runs/${id}/fills`, { side: 'sell', shares: 40, price: '12.00', fee: '0.10', filledOn: FRI })
  c.ok(refused.status === 409 && (await jsonOf(refused)).error === 'split-held', 'a sell dated on the split day -> 409 split-held')

  // ---- Friday 10:10: the owner edits the figures on the web
  k.at(FRI, '10:10:00')
  const mark2 = sends.length
  // stored times have whole seconds and a cycle is read through the answers created after it (`>`), so a cycle made in the answer's second would not scale: the cycle is made an hour older
  await k.pool.query('UPDATE vr_cycles SET created_at = created_at - INTERVAL 1 HOUR WHERE run_id = ?', [id])
  const answered = await post(`/runs/${id}/split-answers`, { effectiveOn: FRI, kind: 'edited', sharesBefore: 100, sharesAfter: 400, cashInLieuCents: 0 })
  const answer = (await jsonOf(answered)).answer
  c.ok(answered.status === 201 && answer.kind === 'edited' && answer.sharesBefore === 100 && answer.sharesAfter === 400 && answer.cashInLieuCents === 0, `POST /api/runs/:id/split-answers (edited, 400 shares, no cash) -> 201: ${JSON.stringify(answer)}`)
  const again = mentions(mark2)
  c.ok(again.length === 1 && again[0]!.text.includes('VR cycle 1'), `the cycle message is sent again: ${JSON.stringify(again.map((s) => s.text.slice(0, 60)))}`)
  const after = await get(`/vr/runs/${id}`)
  const c2 = after.cycle
  c.ok(c2.openShares === 400 && c2.buyLot === cy.buyLot * 4 && c2.sellLot === cy.sellLot * 4 && c2.vCents === cy.vCents && c2.bandMinCents === cy.bandMinCents && c2.bandMaxCents === cy.bandMaxCents && after.books.shares === 400 && after.books.poolCents === before.books.poolCents,
    `the cycle reads in the new terms: ${c2.openShares} shares, lots ${c2.buyLot} and ${c2.sellLot}, V, the band and the Pool unchanged`)
  const [firstBuy, firstSell, oldBuy, oldSell] = [BigInt(after.ladder.buy[0].price), BigInt(after.ladder.sell[0].price), BigInt(before.ladder.buy[0].price), BigInt(before.ladder.sell[0].price)]
  c.ok(after.ladder.buy[0].shares === cy.buyLot * 4 && oldBuy - 4n * firstBuy >= 0n && oldBuy - 4n * firstBuy < 400n && 4n * firstSell - oldSell >= 0n && 4n * firstSell - oldSell < 400n,
    `the ladder's lots are 4 times and its rungs a quarter, to the cent: first buy ${oldBuy} -> ${firstBuy}, first sell ${oldSell} -> ${firstSell}`)

  // ---- a sell of 40 books, the answer is used
  const sold = await post(`/vr/runs/${id}/fills`, { side: 'sell', shares: 40, price: '12.00', fee: '0.10', filledOn: FRI })
  const booked = await get(`/vr/runs/${id}`)
  c.ok(sold.status === 201 && booked.books.shares === 360 && booked.books.poolCents === after.books.poolCents + 48_000 - 10, `a sell of 40 shares @ 12.00 books: ${booked.books.shares} shares, Pool ${booked.books.poolCents}`)
  const back = await c.req('DELETE', `/runs/${id}/split-answers/${answer.id}`, undefined, c.token)
  c.ok(back.status === 409 && (await jsonOf(back)).error === 'split-answer-used' && (await get(`/runs/${id}/split`)).answers.length === 1, 'taking the answer back -> 409 split-answer-used, the answer stays')
  k.live.delete('SHVR')
}
