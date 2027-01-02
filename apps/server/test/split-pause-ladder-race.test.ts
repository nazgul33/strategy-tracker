import { describe, expect, it } from 'bun:test'
import { sendToday } from '../src/pipeline/send-today'
import { makeWaitingAfterSplit } from '../src/pipeline/split-recorded'
import { quietConsole } from './split-events-fixture'
import { CLOSE, HALVED, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

// A VR ladder is owed from the write of his answer on, so the morning job can send it before the caller that follows does.
quietConsole()

const answer = { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 }
const ladders = (x: AllWorld) => x.sent.filter((s) => s.text.includes('VR cycle'))

/** A VR run in mid-cycle, paused by the recorded 2 for 1 at 10:00. */
async function paused() {
  const x = allWorld('10:00')
  const vr = await x.run('vr')
  x.stored()
  x.provider.close = HALVED
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect(await x.status(vr.id)).toBe('paused')
  return { x, vr }
}

/** The morning job runs once, right before the next send of the hooks. */
function morningBeforeTheSend(x: AllWorld) {
  const send = x.hooks.sendToday
  x.hooks.sendToday = async (...args) => {
    x.hooks.sendToday = send
    await x.morning('10:00')
    return send(...args)
  }
}

describe('the morning job between his act and its send: one ladder', () => {
  it('an answer on the run page', async () => {
    const { x, vr } = await paused()
    morningBeforeTheSend(x)
    const res = await x.req('POST', `/runs/${vr.id}/split-answers`, answer)
    expect(res.body).toMatchObject({ today: { kind: 'none', why: 'already-out' } })
    expect(ladders(x)).toHaveLength(1)
  })

  it('the Confirm button', async () => {
    const { x, vr } = await paused()
    morningBeforeTheSend(x)
    await x.press(x.about(vr.id).at(-1)!.buttons.find((b) => b.startsWith('sp:c:'))!)
    expect(await x.status(vr.id)).toBe('active')
    expect(ladders(x)).toHaveLength(1)
  })

  it('a Resume of a run he had paused himself and answered', async () => {
    const x = allWorld('10:00')
    const vr = await x.run('vr')
    x.stored()
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    expect((await x.req('PATCH', `/vr/runs/${vr.id}`, { status: 'paused' })).status).toBe(200)
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    expect((await x.req('POST', `/runs/${vr.id}/split-answers`, answer)).status).toBe(201)
    morningBeforeTheSend(x)
    const res = await x.req('PATCH', `/vr/runs/${vr.id}`, { status: 'active' })
    expect(res.body).toMatchObject({ today: { kind: 'none', why: 'already-out' } })
    expect(ladders(x)).toHaveLength(1)
  })

  it('the record\'s step, between finding the ladder owed and sending it', async () => {
    const { x, vr } = await paused()
    // his answer, with no send after it: the ladder stays owed
    x.hooks.sendToday = async () => ({ kind: 'none', why: 'failed' })
    expect((await x.req('POST', `/runs/${vr.id}/split-answers`, answer)).status).toBe(201)
    const step = makeWaitingAfterSplit(x.deps, async (...args) => {
      await x.morning('10:00')
      return sendToday(...args)
    })
    await step({ ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1 }, undefined as never)
    expect(ladders(x)).toHaveLength(1)
  })

  it('a "no split" owes none: the reply is not "already out"', async () => {
    const x = allWorld('10:00')
    const vr = await x.run('vr')
    x.stored()
    x.provider.price = HALVED
    x.provider.close = CLOSE
    await x.hooks.look('TQQQ')
    expect(await x.status(vr.id)).toBe('paused')
    const res = await x.req('POST', `/runs/${vr.id}/split-answers`, { effectiveOn: TODAY, kind: 'none', sharesBefore: 30 })
    expect(res.body).toMatchObject({ today: { kind: 'sent', same: true } })
    expect(ladders(x)).toHaveLength(1)
  })
})
