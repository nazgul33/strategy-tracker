// A run that holds no shares and is asked rather than answered by itself: with the ratio known its message takes a confirm.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { buildSplitHoldKeyboard } from '@st/telegram'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { openSplitEvents } from '../src/wire/split-events'
import { PREV, TODAY, buttons, head, labels, tellWorld } from './split-tell-fixture'

const ASK = 'The run holds no shares, so the split changes no figure. If an order from before the split has filled, book that fill first. '
  + 'Then confirm the split, or press No split.'
const CHANGED = 'The figures changed since this question was sent.'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

/** An MR run with no shares whose buy of the day before may have filled, so the recorded split of today is asked, not answered by itself. */
async function asked() {
  const x = tellWorld()
  const run = await x.run('mr', 0)
  await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: PREV, kind: 'buy_loc', bucketIdx: 0, limitPrice: 612_000n, shares: 14, status: 'open' }])
  x.w.recorded()
  await openSplitEvents(x.deps)
  const sentToday: number[] = []
  const actions = makeSplitHoldActions({
    ...x.deps, splitHooks: { look: async () => {}, sendToday: async (runId) => { sentToday.push(runId); return { kind: 'sent', same: false } } },
  })
  const press = () => actions.onSplitHold('42', `sp:c:${run.id}:${TODAY}:0:0`)
  const answers = () => x.w.repos.runSplitRepo.listForRun(run.id)
  return { x, run, press, answers, sentToday }
}

describe('the question of a run with no shares', () => {
  test('ratio known: what to do first, then Confirm split or No split', async () => {
    const { x, run } = await asked()
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]!.text).toBe(`${head(run.id, 'mr')}\n${ASK}`)
    expect(buttons(x.sent[0]!)).toEqual([`sp:c:${run.id}:${TODAY}:0:0`, `sp:n:${run.id}:${TODAY}`])
    expect(labels(x.sent[0]!)).toEqual(['Confirm split', 'No split'])
    expect((await x.eventOf(run.id)).askedAt).not.toBeNull()
  })

  test('the Confirm press stores no shares and no cash, closes the event and the run goes on', async () => {
    const { x, run, press, answers, sentToday } = await asked()
    await press()
    expect(await answers()).toMatchObject([{ kind: 'confirmed', effectiveOn: TODAY, sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 }])
    expect(await x.eventOf(run.id)).toMatchObject({ closedBy: 'answered' })
    expect((await x.runOf(run.id)).status).toBe('active')
    expect(sentToday).toEqual([run.id])
    expect(x.sent).toHaveLength(2)
  })

  test('a fill booked meanwhile: the press stores nothing and asks with the new figures', async () => {
    const { x, run, press, answers, sentToday } = await asked()
    await x.w.repos.fillRepo.insert({ runId: run.id, bucketIdx: 0, side: 'buy', ticker: 'TQQQ', shares: 14, price: 612_000n, fee: 0, filledOn: PREV, source: 'manual' })
    const state = await x.w.repos.bucketRepo.loadState(run.id)
    state.buckets[0] = { index: 0, state: 'held', shares: 14, buyPrice: 612_000n, buyFeeCents: 0, filledOn: PREV }
    x.w.f.states.set(run.id, state)
    await press()
    expect(await answers()).toEqual([])
    expect(sentToday).toEqual([])
    expect(x.sent[1]!.text).toStartWith(`${CHANGED}\nCurrent figures: shares after 28 (from 14)`)
    expect(x.sent[1]!.extra).toEqual({ reply_markup: buildSplitHoldKeyboard(run.id, TODAY, 0, 28, { confirm: 'Confirm', none: 'No split' }) })
  })
})
