import { describe, expect, it } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { quietConsole } from './split-events-fixture'
import { HALVED, SPLIT, TODAY, allWorld } from './split-pause-all-fixture'

// A provider amends a ratio: after an answer no list goes out again by itself, and before one the answer still brings its list.
quietConsole()

const AMENDED = { ...SPLIT, numerator: 3 }
const answer = (numerator: number) => ({ effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 30 * numerator, cashInLieuCents: 0 })

/** An MR run paused by the recorded 2 for 1 of TODAY at 10:00. */
async function paused() {
  const x = allWorld('10:00')
  const run = await x.run('mr')
  x.stored()
  x.provider.close = HALVED
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect(await x.status(run.id)).toBe('paused')
  const rows = () => x.w.repos.orderRepo.listForRun(run.id, TODAY)
  return { x, run, rows }
}

describe('a ratio amended on an MR run', () => {
  it('after his answer, with the new list cancelled by hand: he is told to check, no second list goes out, and answering again brings one', async () => {
    const { x, run, rows } = await paused()
    const res = await x.req('POST', `/runs/${run.id}/split-answers`, answer(2))
    expect(res.body.today.kind).toBe('sent')
    for (const o of await rows()) await x.w.repos.orderRepo.setStatus(o.id, 'cancelled', 'other')
    const [before, sent] = [structuredClone(await rows()), x.sent.length]
    x.provider.listed = [AMENDED]
    await x.deps.recordSplits!('TQQQ', [AMENDED])
    expect(await rows()).toEqual(before)
    const told = x.sent.slice(sent).map((s) => s.text)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain("answered 2-for-1, the provider records 3-for-1. Your answer stands, and no orders you already got are redone. If 3-for-1 is right, press Take back on the run's page and answer again. Orders at the broker are yours to judge.")
    expect((await x.req('DELETE', `/runs/${run.id}/split-answers/${res.body.answer.id}`)).status).toBe(200)
    const again = await x.req('POST', `/runs/${run.id}/split-answers`, answer(3))
    expect(again.body.today.kind).toBe('sent')
    expect((await rows()).some((o) => o.status === 'open')).toBe(true)
  })

  it('before he answers: the answer brings the list', async () => {
    const { x, run, rows } = await paused()
    x.provider.listed = [AMENDED]
    await x.deps.recordSplits!('TQQQ', [AMENDED])
    const res = await x.req('POST', `/runs/${run.id}/split-answers`, answer(3))
    expect(res.body.today.kind).toBe('sent')
    expect((await rows()).some((o) => o.status === 'open')).toBe(true)
  })
})
