import { describe, expect, test } from 'bun:test'
import { roundDiv } from '@st/core/money'
import { A_NEXT } from './ib-assumed-fixture'
import { WED } from './ib-assumed-http-fixture'
import { seededRun } from './ib-closed-as-of-fixture'

describe("a live run's detail: lastClose is on the valuation's basis", () => {
  test("a live run with an owner's 2-for-1 dated the order day: lastClose is half the stored close and matches books' stock value", async () => {
    const s = await seededRun()
    expect((await s.enterSplit({ effectiveOn: WED, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    const d = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
    expect(d.lastClose).toEqual({ date: A_NEXT, close: '155000' })
    expect(d.books.shares).toBe(224)
    expect(Number(roundDiv(155_000n * 224n, 100n))).toBe(d.books.evalCents)
    expect(d.books.evalCents).toBe(347_200)
  })

  test('with no split it is the stored close', async () => {
    const s = await seededRun()
    const d = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
    expect(d.lastClose).toEqual({ date: A_NEXT, close: '310000' })
  })
})
