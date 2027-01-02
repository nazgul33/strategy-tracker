/**
 * A fraction's cash ends the cycle that held it (G8), one run on a ticker of its own (IBFE: 20 splits, pool 2000.00, cost 0) over three trading days after
 * the one-step end step's last, through the real HTTP app, the real split recorder and the real routes. The closes as traded: 10.00 up to day 1, then 100.00
 * (the provider's 1-for-10 reverse split is dated day 2, and from that morning on it answers every earlier close times ten).
 *   day 0  the run is created: cycle 1 starts here
 *   day 1  9 sh are typed at 10.00; a split entered by hand dated day 0, between the cycle's start and its first fill, is 422 `ib-split-before-fills`
 *   day 2  the provider's 1-for-10 split is recorded (9 sh would be 0.9 of a share), which pauses the run; "fix shares and price" with 0 sh and 12.34
 *          of cash answers the split, so the run goes on, and asks for the end
 *          (409 `ib-cycle-ends`) and, with the token, ends cycle 1: its result is the cash less the nine shares' cost, cycle 2's pool starts from it;
 *          the correction reads `cycleSeq` 1; a second one dated the end morning is 422 `ib-end-morning-closed` over HTTP, and Telegram's
 *          "Split as assumed" on that morning replies `ib-split-already`
 */
import { nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { makeIbActions } from '../apps/server/src/wire/ib-actions'
import { jsonOf, type E2eCtx } from './e2e-ctx'
import { makeIbKit, SPLITS, type IbKit } from './e2e-ib-kit'
import { S } from './e2e-ib-oneshot'
import { closeOthers } from './e2e-split-calendar-ib'
import { noHooks } from '../apps/server/test/no-hooks'

const FE = 'IBFE'
const NAME = 'E2E IB fraction'
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const TOKEN = /^[0-9a-f]{12}$/
const POOL_CENTS = 200_000
const CASH_CENTS = 1234

const days: ISODate[] = [nextTradingDay(S(5))]
while (days.length < 3) days.push(nextTradingDay(days.at(-1)!))
/** The n-th trading day of the story (0 to 2), from the one after the one-step end step's last. */
export const E = (n: number): ISODate => days[n]!

/** Runs the evening job of `day`, checks that it stored the close of IBFE, and leaves the clock at 17:05 that day. */
async function eve(k: IbKit, day: ISODate): Promise<void> {
  const res: any = await k.evening(day)
  k.clock(day, '17:05')
  k.c.ok(res.stored === 1 && res.behind === 0, `the evening job of ${day} stored the close of ${FE}: ${JSON.stringify(res)}`)
}

const splitRows = async (k: IbKit) => (await k.repos.priceSplitRepo.listForTicker(FE)).map((s) => `${s.effectiveOn} ${s.numerator}:${s.denominator} ${s.source}`)

export async function checkFractionEnd(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, sent: readonly { text: string }[]): Promise<void> {
  const closes = { [prevTradingDay(E(0))]: '10.00', [E(0)]: '10.00', [E(1)]: '10.00', [E(2)]: '100.00' }
  const k = makeIbKit(c, dayDeps, http, sent, { ticker: FE, name: NAME, closes, highs: {}, pre: {}, splits: { [E(2)]: { numerator: 1, denominator: 10 } } })
  k.install()
  try {
    const runs = () => `/ib/runs/${k.state.id}`
    k.clock(E(0), '04:00')
    await closeOthers(k)
    const created = await k.send('POST', '/ib/runs', { name: NAME, ticker: FE, poolCents: POOL_CENTS, splits: SPLITS, compounding: false, costPpm: 0 })
    c.ok(created.status === 201, `POST /api/ib/runs ${FE} (20 splits, pool 2000.00, cost 0) -> 201`)
    k.state.id = ((await jsonOf(created)) as { id: number }).id

    // ---- day 1: 9 sh are typed at 10.00; a split dated before the first fill is refused
    k.clock(E(1), '10:00')
    const typed = await k.send('POST', `${runs()}/fills`, { side: 'buy', shares: 9, price: '10.00', filledOn: E(1) })
    c.ok(typed.status === 201, `a typed buy of 9 sh at 10.00 dated day 1 (${E(1)}) -> 201`)
    await eve(k, E(1))
    const early = await k.send('POST', `${runs()}/splits`, { effectiveOn: E(0), ratioNum: 1, ratioDen: 10 })
    c.ok(early.status === 422 && same(await jsonOf(early), { error: 'ib-split-before-fills', earliest: E(1) }) && same(await splitRows(k), []) && ((await k.get(`${runs()}/corrections`)) as any[]).length === 0,
      `POST /splits 1:10 dated ${E(0)}, the day cycle 1 started and the day before its first fill -> 422 ib-split-before-fills with earliest ${E(1)}; nothing is recorded or answered`)

    // ---- day 2, 04:30: the provider's 1-for-10 split is recorded; 9 sh are 0.9 of a share, which the split rounds away
    k.clock(E(2), '04:30')
    const before = k.texts().length
    await k.recordReported(E(2))
    const pause = [t('split-pause-head', 'en', { ticker: FE, ratio: t('split-pause-ratio', 'en', { num: 1, den: 10 }), day: E(2), id: k.state.id, name: NAME }), t('split-pause-no-shares', 'en')].join('\n')
    const notice = renderSplitRecorded({ ticker: FE, effectiveOn: E(2), numerator: 1, denominator: 10, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], paused: [{ id: k.state.id, name: NAME }], answerDiffers: [], nearOwnerSplit: null }, 'en')
    c.ok(same(await splitRows(k), [`${E(2)} 1:10 provider`]) && same(k.texts().slice(before), [pause, notice]) && (await k.detail()).run.status === 'paused',
      `the provider's split is recorded, the run is paused for it, and the owner is told of both once, naming the run: ${k.texts().slice(before).join(' | ')}`)
    c.ok(((await k.get(`${runs()}/cycles`)) as any[]).length === 1 && ((await k.get(`${runs()}/cycles`)) as any[])[0].ended === false,
      'the split is assumed and not yet answered: the end it would bring rests on an assumption, so cycle 1 is still the only, open cycle')

    // ---- day 2, 10:00: "fix shares and price" with no share and the broker's cash for the fraction ends cycle 1
    k.clock(E(2), '10:00')
    const fix = { kind: 'manual', effectiveOn: E(2), shares: 0, amountCents: CASH_CENTS }
    let written = -1
    const { asked, res } = await k.acceptEnd('POST', `${runs()}/corrections`, fix, async () => { written = ((await k.get(`${runs()}/corrections`)) as any[]).length })
    c.ok(asked.status === 409 && TOKEN.test(asked.body.token) && same(asked.body, { error: 'ib-cycle-ends', endsOn: E(2), seq: 1, book: [], token: asked.body.token, leaves: [] })
      && written === 0, `POST /corrections { manual, 0 sh, cash 12.34 } dated ${E(2)} -> 409 ib-cycle-ends: it ends cycle 1 on ${E(2)} with nothing to book; nothing is written`)
    const body = await jsonOf(res)
    c.ok(res.status === 201 && Object.keys(body).join() === 'id,today' && typeof body.id === 'number' && same(body.today, { kind: 'none', why: 'no-price' }) && (await k.detail()).run.status === 'active',
      'the same request with the 409\'s token -> 201 { id, today }: the answer resumes the run, which has no price of today for orders')

    // ---- the cash belongs to the cycle that held the shares: its result, the next pool, the Corrections tab
    const cost = 9_000
    const cycles = (await k.get(`${runs()}/cycles`)) as any[]
    c.ok(cycles.length === 2 && cycles[0].seq === 2 && cycles[0].startDate === E(2) && cycles[0].ended === false && cycles[0].poolCents === POOL_CENTS - cost + CASH_CENTS && cycles[0].surplusCents === 0
      && cycles[1].seq === 1 && cycles[1].ended === true && cycles[1].endDate === E(2) && cycles[1].realizedCents === CASH_CENTS - cost && cycles[1].poolCents === POOL_CENTS && cycles[1].feesCents === 0,
    `GET /cycles: cycle 1 ended with its result 12.34 less the nine shares' cost 90.00 = ${CASH_CENTS - cost}c, cycle 2 starts on ${E(2)} with the pool ${POOL_CENTS - cost + CASH_CENTS}c (2000.00 less the cost plus the cash): ${JSON.stringify(cycles.map((x) => [x.seq, x.poolCents, x.realizedCents]))}`)
    const corrections = (await k.get(`${runs()}/corrections`)) as any[]
    const { createdAt: _at, ...row } = corrections[0] ?? {}
    c.ok(corrections.length === 1 && same(row, {
      id: body.id, kind: 'manual', effectiveOn: E(2), ratioNum: null, ratioDen: null, shares: 0, avgPrice: '0', amountCents: CASH_CENTS, note: null, cycleSeq: 1,
      answersSplit: false, ratioMismatch: false, recordedRatio: { ratioNum: 1, ratioDen: 10 },
    }), `GET /corrections: the answer reads cycle 1 (cycleSeq 1), where the cash was counted, and cannot be taken back (answersSplit false: the ended cycle stands on it): ${JSON.stringify(row)}`)

    // ---- cycle 2 has opened on that morning: another correction dated it would change a frozen end
    const again = await k.send('POST', `${runs()}/corrections`, { kind: 'manual', effectiveOn: E(2), shares: 0, amountCents: 99 })
    c.ok(again.status === 422 && same(await jsonOf(again), { error: 'ib-end-morning-closed' }) && ((await k.get(`${runs()}/corrections`)) as any[]).length === 1,
      'a second "fix shares and price" with cash dated the end morning -> 422 ib-end-morning-closed; nothing is written')
    const replies: string[] = []
    await makeIbActions({ repos: k.repos, allowedChatIds: ['chat-1'], send: async (_chat, text) => { replies.push(text) }, lang: 'en', today: k.today, now: k.now, splitHooks: noHooks }).onIbAction('chat-1', `ib:s:${k.state.id}:${E(2)}`)
    c.ok(same(replies, [t('ib-split-already', 'en')]) && ((await k.get(`${runs()}/corrections`)) as any[]).length === 1,
      'the "Split as assumed" button of that morning replies "That split is already answered." and writes nothing (on Telegram the answer is what ended the cycle)')
    c.ok((await k.send('PATCH', runs(), { status: 'closed' })).status === 200, `the run of ${FE} is closed`)
  } finally {
    k.restore()
  }
}
