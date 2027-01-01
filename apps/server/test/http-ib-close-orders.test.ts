import { describe, expect, it } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { quietConsole } from './split-events-fixture'
import { ibSplitWorld, TODAY, type IbSplitWorld } from './ib-split-pause-fixture'

quietConsole()

const close = (s: IbSplitWorld) => s.req('PATCH', s.base(s.run.id), { status: 'closed' })
/** Today's day as the 04:30 job left it, with one order out. */
async function fix(s: IbSplitWorld) {
  const row = { runId: s.run.id, tradeDate: TODAY, stateJson: '{}', explainJson: '[]', engineVersion: IB_ENGINE_VERSION }
  const ordersJson = JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '612000', shares: 14, remarks: [] }])
  const part = { ...row, cycleSeq: 1, price: null, fixedAt: Math.floor(s.clock.at.getTime() / 1000) }
  await s.w.repos.ibDayPlanRepo.fix(
    [{ ...part, part: 'limit', ordersJson: '[]' }, { ...part, part: 'close', ordersJson }],
    { ...row, kind: 'morning', ordersJson, delivery: 'telegram' },
  )
}

describe('closing an IB run with orders out', () => {
  it('closing a run with live orders of today sends the close notice with their count', async () => {
    const s = await ibSplitWorld()
    await fix(s)
    expect(await close(s)).toEqual({ status: 200, body: { ok: true } })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(`#${s.run.id} TQQQ closed`)
    expect(s.sent[0]).toContain('Open orders cancelled here: 1.')
  })

  const silent = [
    ['a day with nothing fixed', async () => {}],
    ['a voided day', async (s: IbSplitWorld) => { await fix(s); await s.req('PATCH', s.base(s.run.id), { status: 'paused' }); s.sent.length = 0 }],
    ['a day after its close', async (s: IbSplitWorld) => { await fix(s); s.clock.at = new Date(`${TODAY}T22:00:00Z`) }],
  ] as const
  for (const [name, arrange] of silent) {
    it(`${name} sends nothing`, async () => {
      const s = await ibSplitWorld()
      await arrange(s)
      expect((await close(s)).status).toBe(200)
      expect(s.sent).toEqual([])
    })
  }
})
