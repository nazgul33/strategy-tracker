import { describe, test, expect } from 'bun:test'
import { newVrRun, vrSetup } from './vr-http-fixture'

const BUY = { side: 'buy', shares: 10, price: '45.15', filledOn: '2026-11-04' }
const HOUR_MS = 3_600_000

async function withRun() {
  const s = await vrSetup()
  const id = await newVrRun(s)
  const post = async (body: unknown, key: string) => {
    const res = await s.app.request(`/api/vr/runs/${id}/fills`, { method: 'POST', headers: { 'content-type': 'application/json', ...s.auth, 'Idempotency-Key': key }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  return { ...s, id, post }
}

describe('an Idempotency-Key past its 24 hours', () => {
  test('a key stored 25 h ago that the sweep has not deleted books a new entry with the same body', async () => {
    const s = await withRun()
    const a = await s.post(BUY, 'key-1')
    s.f.vr.idempotency[0]!.createdAt = new Date(Date.now() - 25 * HOUR_MS)
    const b = await s.post(BUY, 'key-1')
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.body.id).not.toBe(a.body.id)
    expect(s.f.vr.fills).toHaveLength(2)
    expect(s.f.vr.idempotency).toHaveLength(1)
  })

  test('a key stored 23 h ago still replays', async () => {
    const s = await withRun()
    const a = await s.post(BUY, 'key-1')
    s.f.vr.idempotency[0]!.createdAt = new Date(Date.now() - 23 * HOUR_MS)
    expect(await s.post(BUY, 'key-1')).toEqual(a)
    expect(s.f.vr.fills).toHaveLength(1)
  })
})
