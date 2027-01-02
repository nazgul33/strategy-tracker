import { afterEach, beforeEach, expect, test } from 'bun:test'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { IB_TODAY, silence } from './ib-day-fixture'
import { HALVED } from './ib-split-pass-fixture'
import { secondSetup } from './ib-second-list-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

test('a removed split that pauses the run: over its two messages each order to cancel is named once', async () => {
  const s = await secondSetup()
  await s.pass('04:31')
  s.at('11:00')
  s.price.value = HALVED
  s.priced(HALVED)
  const base = `/api/ib/runs/${s.runId}`
  expect((await s.req('POST', `${base}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
  const answer = (await s.f.repos.ibCorrectionRepo.listForRun(s.runId)).find((c) => c.kind === 'split')!
  expect((await s.req('DELETE', `${base}/corrections/${answer.id}`)).status).toBe(204)
  const out = (await s.full()).flatMap((p) => ordersOf(p.ordersJson)!).filter((o) => o.price !== null)
  expect(out.length).toBeGreaterThan(1)
  s.f.pendingSplits.push({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: 0, lastTriedAtMs: 0 })

  const before = s.sent.length
  expect((await s.req('DELETE', `${base}/splits/${IB_TODAY}`)).body).toMatchObject({ paused: { found: 'pending' } })
  const messages = s.sent.slice(before)
  expect(messages).toHaveLength(2)
  // the cancel message writes "14 sh @ $61.20", a pause message "14 @ 61.20"
  const named = [...messages.join('\n').matchAll(/(\d+)(?: sh)? @ \$?(\d+\.\d\d)/g)].map((m) => `${m[1]} @ ${m[2]}`)
  expect(named.sort()).toEqual(out.map((o) => `${o.shares} @ ${(Number(o.price) / 10_000).toFixed(2)}`).sort())
})
