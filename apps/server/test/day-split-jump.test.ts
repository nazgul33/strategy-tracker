import { describe, expect, test } from 'bun:test'
import { runMorningPipeline, type MorningSteps } from '../src/pipeline/day'
import { openSplitEvents } from '../src/wire/split-events'
import { lookForJumps } from '../src/wire/split-jump'
import { quietConsole } from './split-events-fixture'
import { JUMPED, jumpFixture, LAST_CLOSE } from './split-jump-fixture'
import { cycle1, openCycle } from './vr-day-fixture'

quietConsole()

/** The 07:30 job with the real jump look over an MR run and a VR run whose cycle is over, at a price of today of `price`. */
async function morning(price: bigint) {
  const x = jumpFixture()
  const mr = await x.w.run('mr')
  const vr = await x.w.run('vr')
  await openCycle(x.w.f, cycle1(vr.id))
  x.provider.price = price
  const sent: string[] = []
  x.deps.send = async (_chat, text) => { sent.push(text) }
  const steps: MorningSteps = { lookForJumps: (deps) => lookForJumps(deps, undefined, x.tell), openSplitEvents, sendPauseLines: async () => {} }
  await runMorningPipeline(x.deps, steps)
  const planned = async () => ({ mr: (await x.w.repos.orderRepo.listForRun(mr.id, x.deps.today())).length, vr: x.w.f.vr.cycles.length })
  return { x, mr, vr, sent, planned: await planned() }
}

describe('the morning job with the real jump look', () => {
  test('a jump pauses the MR and the VR run of the ticker before anything is planned, and nothing is planned or sent for them', async () => {
    const { x, mr, vr, sent, planned } = await morning(JUMPED)
    expect([await x.status(mr), await x.status(vr)]).toEqual(['paused', 'paused'])
    expect(x.told.map((t) => [t.runId, t.what])).toEqual([[mr.id, 'pause'], [vr.id, 'pause']])
    expect(planned).toEqual({ mr: 0, vr: 1 })
    expect(sent).toEqual([])
  })

  test('the same morning with no jump plans both', async () => {
    const { x, mr, vr, sent, planned } = await morning(LAST_CLOSE)
    expect([await x.status(mr), await x.status(vr)]).toEqual(['active', 'active'])
    expect(planned.mr).toBeGreaterThan(0)
    expect(planned.vr).toBe(2)
    expect(sent.length).toBeGreaterThan(0)
  })
})
