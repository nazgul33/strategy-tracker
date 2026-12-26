import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { brokerEvidenceOf } from '../src/domain/pending-evidence'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { makeFakes, makeDeps, loginAs, createRun } from './http-fakes'

describe('http pending: broker rows', () => {
  test('GET /api/mr/pending lists a broker row with captureId null and detected null', async () => {
    const f = makeFakes()
    Object.assign(f.repos, {
      brokerEvidenceRepo: fakeBrokerEvidenceRepo([brokerEvidenceOf({ brokerFillId: 9001, side: 'buy', filledOn: '2026-11-10', type: 'loc', price: 1_512_300n, shares: 10, orderTime: '09:30:00' })]),
    })
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const runId = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 5000, poolCents: 1000000 })
    await f.repos.pendingRepo.insert({
      runId, ticker: 'AAPL', captureId: null, brokerFillId: 9001, bucketIdx: null, side: 'buy', shares: 10, price: 1_512_300n, fee: 123, filledOn: '2026-11-10', status: 'pending',
    })

    const rows = await (await app.request('/api/mr/pending', { headers: auth })).json()

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ captureId: null, brokerFillId: 9001, detected: null, edited: false, hasImage: false })
  })
})
