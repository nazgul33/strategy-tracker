import { describe, expect, test } from 'bun:test'
import { vrSetup, newVrRun, seedCycle } from './vr-http-fixture'

// The owner placed the rungs of a VR run at the broker himself, so closing it says how many to cancel there.
describe('closing a VR run', () => {
  async function run(withCycle: boolean) {
    const s = await vrSetup()
    const id = await newVrRun(s)
    await s.f.repos.vrFillRepo.insert({ runId: id, side: 'buy', shares: 177, price: 500_000n, fee: 0, filledOn: '2026-11-02', source: 'manual' })
    if (withCycle) await seedCycle(s, id)
    const close = () => s.req('PATCH', `/api/vr/runs/${id}`, { status: 'closed' })
    return { s, id, close }
  }

  test('with open rungs it sends the close notice with their count', async () => {
    const { s, id, close } = await run(true)
    const detail = (await s.req('GET', `/api/vr/runs/${id}`)).body
    const count = detail.ladder.buy.length + detail.ladder.sell.length
    expect(count).toBeGreaterThan(0)
    expect(await close()).toEqual({ status: 200, body: { ok: true } })
    const text = `🚫 Run #${id} TQQQ closed. Open orders cancelled here: ${count}. Cancel any still live at your broker.`
    expect(s.f.sent.map((m) => m.text)).toEqual([text])
    expect(s.f.notifications.map((n) => n.text)).toEqual([text])
  })

  test('without rungs it sends none', async () => {
    const { s, close } = await run(false)
    expect((await close()).status).toBe(200)
    expect(s.f.sent).toEqual([])
    expect(s.f.notifications).toEqual([])
  })
})
