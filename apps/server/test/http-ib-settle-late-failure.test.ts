import { describe, expect, it, spyOn } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'

/** 100 shares booked, Monday assumed with a buy of 12, Tuesday assumed with nothing filled. */
async function threeDays() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  return s
}

/** From the moment the settle has committed, reading the cycles fails: the step after it (`endWrite`) throws. */
function failAfterSettle(s: Awaited<ReturnType<typeof threeDays>>) {
  const repo = s.f.repos.ibSettledDayRepo
  const settle = repo.settle.bind(repo)
  let committed = false
  repo.settle = async (...args) => {
    const result = await settle(...args)
    committed = true
    return result
  }
  const cycles = s.f.repos.ibCycleRepo
  const list = cycles.listForRun.bind(cycles)
  cycles.listForRun = async (runId) => {
    if (committed) throw new Error('database went away')
    return list(runId)
  }
}

describe('a settle that committed answers success', () => {
  it('"Filled as assumed": a failure of the step after the settle is logged and the result is answered', async () => {
    const s = await threeDays()
    failAfterSettle(s)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.settle(A_NEXT)
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }, { date: A_NEXT, fills: 0 }], left: [], resent: false })
      expect(res.body.fillIds).toHaveLength(1)
      expect(errors.mock.calls.some((c) => String(c[0]).includes('ib cycle after a committed write failed:'))).toBe(true)
    } finally {
      errors.mockRestore()
    }
    expect(s.marks()).toEqual([[A_DAY, 'assumed'], [A_NEXT, 'assumed']])
    expect(s.f.ib.fills).toHaveLength(2)
  })

  it('"Edit and book": the same', async () => {
    const s = await threeDays()
    failAfterSettle(s)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ resent: false })
      expect(res.body.ids).toHaveLength(1)
      expect(errors.mock.calls.some((c) => String(c[0]).includes('ib cycle after a committed write failed:'))).toBe(true)
    } finally {
      errors.mockRestore()
    }
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
  })
})
