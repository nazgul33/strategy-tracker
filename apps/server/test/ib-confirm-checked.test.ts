import { describe, expect, test } from 'bun:test'
import type { PressResult } from '../src/domain/pending-press'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { L, pressTools, R } from './ib-confirm-checked-fixture'
import { threeDays } from './ib-pending-confirm-fixture'

const SELL_25 = { side: 'sell', shares: 25, price: 331_000n, orderPrice: 331_000n } as const
const BUY_12 = { shares: 12, price: 310_200n, orderPrice: 314_000n } as const
const day0 = (r: PressResult, n = 0) => r.days[n]!

/** Runs `fn` with the logger replaced: the log line of a failing image drop is expected output. */
async function quiet<T>(fn: () => Promise<T>): Promise<{ out: T; logged: string[] }> {
  const logged: string[] = []
  const was = console.error
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')) }
  try { return { out: await fn(), logged } } finally { console.error = was }
}

describe('the IB press writes a screenshot day whole', () => {
  test('a screenshot day is written whole: deletes and bookings in one write, fills in rank order', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const sell = await t.pending(SELL_25)
    const buy = await t.pending(BUY_12)
    const typed = await t.fill('buy', 3, 300_000n, A_DAY)
    const written: unknown[] = []
    const real = t.f.repos.ibPendingRepo.writeDay
    t.f.repos.ibPendingRepo.writeDay = (runId, w, closing) => { written.push(w); return real(runId, w, closing) }
    const res = await p.press({ [A_DAY]: { take: [L(sell), L(buy)], delete: [R(typed)] } })
    expect(res.ask).toBeNull()
    expect(res.days).toEqual([{ day: A_DAY, groups: [A_DAY], status: 'done', booked: 2, deleted: 1, cleared: 0, applied: 0, settled: 0, refused: [] }])
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({ deleteIds: [typed], confirm: [{ id: buy }, { id: sell }] })
    const day = t.f.ib.fills.filter((f) => f.filledOn === A_DAY).sort((a, b) => a.id - b.id)
    expect(day.map((f) => [f.side, f.shares, f.source, f.orderKind])).toEqual([['buy', 12, 'capture', 'main'], ['sell', 25, 'capture', 'quarter']])
    expect([await p.status(sell), await p.status(buy)]).toEqual(['confirmed', 'confirmed'])
    expect(t.f.records.decisions.map((d) => d.outcome)).toEqual(['confirmed', 'confirmed'])
  })

  test('a cleared same row flips confirmed with its decision and leaves its fill unchanged', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const typed = await t.fill('buy', 12, 310_200n, A_DAY)
    const row = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const before = structuredClone(t.f.ib.fills)
    const res = await p.press({})
    expect(day0(res)).toMatchObject({ day: A_DAY, status: 'done', booked: 0, deleted: 0, cleared: 1 })
    expect(await p.status(row)).toBe('confirmed')
    expect(t.f.ib.fills).toEqual(before)
    expect(t.f.ib.fills.find((f) => f.id === typed)!.orderPrice).toBeNull()
    expect(t.f.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { side: 'buy', shares: 12, price: 310_200n, filledOn: A_DAY } }])
  })

  test('a keep tick raises the keep flag in the day\'s write', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending(BUY_12)
    const res = await p.press({ [A_DAY]: { take: [L(row)], keep: [L(row)] } })
    expect(day0(res).status).toBe('done')
    expect(t.f.captureImages.find((i) => i.captureId === 7)).toMatchObject({ keep: true })
  })

  test('a screenshot whose rows are all decided loses its image after the day', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const a = await t.pending(BUY_12)
    const b = await t.pending(SELL_25)
    await p.press({ [A_DAY]: { take: [L(a), L(b)] } })
    expect(t.f.captureImages.some((i) => i.captureId === 7)).toBe(false)
    const other = await t.pending({ ...BUY_12, filledOn: A_NEXT, captureId: 8, orderPrice: null })
    await t.pending({ filledOn: A_NEXT, captureId: 8, shares: 1, price: 200_000n })
    await p.press({ [A_NEXT]: { take: [L(other)] } })
    expect(t.f.captureImages.some((i) => i.captureId === 8)).toBe(true)
  })

  test('a failing image drop is logged and never refuses the written day', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending(BUY_12)
    t.f.repos.captureImageRepo.deleteFor = async () => { throw new Error('disk gone') }
    const { out, logged } = await quiet(() => p.press({ [A_DAY]: { take: [L(row)] } }))
    expect(day0(out)).toMatchObject({ status: 'done', booked: 1 })
    expect(await p.status(row)).toBe('confirmed')
    expect(logged.length).toBeGreaterThan(0)
  })

  test('a row with no date read books on the group\'s day', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    await t.pending({ ...BUY_12, shares: 1, orderPrice: null, price: 100_000n })
    const undated = await t.pending({ filledOn: A_NEXT, dateRead: false, shares: 12, price: 310_200n, orderPrice: 314_000n })
    const [g] = await p.groups()
    expect(g!.lines.some((l) => l.left?.key === L(undated))).toBe(true)
    const res = await p.press({ [A_DAY]: { take: [L(undated)] } })
    expect(day0(res)).toMatchObject({ day: A_DAY, status: 'done', booked: 1 })
    expect(t.f.ib.fills.filter((f) => f.source === 'capture').map((f) => f.filledOn)).toEqual([A_DAY])
  })

  test('a screenshot day lists its waiting rows once, for the rebuilt groups and the bookings', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending(BUY_12)
    const body = await p.bodyOf({ [A_DAY]: { take: [L(row)] } })
    // Every listing of the waiting rows (`listIbPendingPlaced`) asks once which screenshots are kept.
    let listings = 0
    const keptIds = t.f.repos.captureImageRepo.keptIds.bind(t.f.repos.captureImageRepo)
    t.f.repos.captureImageRepo.keptIds = (ids) => { listings++; return keptIds(ids) }
    expect(day0(await p.pressBody(body))).toMatchObject({ day: A_DAY, status: 'done', booked: 1 })
    expect(listings).toBe(1)
  })
})

describe('a refused, stale or asking day stops the run', () => {
  test('a set-level refusal is named by prefix in write order, the others held', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const buy = await t.pending(BUY_12)
    const huge = await t.pending({ side: 'sell', shares: 400, price: 331_000n, orderPrice: 331_000n })
    const before = structuredClone(t.f.ib.fills)
    const res = await p.press({ [A_DAY]: { take: [L(buy), L(huge)] } })
    expect(day0(res)).toMatchObject({
      status: 'refused', error: 'ib-negative-shares', refused: [{ key: L(buy), error: 'pending-day-held', by: L(huge) }, { key: L(huge), error: 'ib-negative-shares' }],
    })
    expect(t.f.ib.fills).toEqual(before)
    expect([await p.status(buy), await p.status(huge)]).toEqual(['pending', 'pending'])
  })

  test('a row that cannot be read as a fill is named on its own line', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const buy = await t.pending(BUY_12)
    const zero = await t.pending({ shares: 3, price: 0n })
    const res = await p.press({ [A_DAY]: { take: [L(buy), L(zero)] } })
    expect(day0(res)).toMatchObject({ status: 'refused', error: 'invalid-price', refused: [{ key: L(buy), error: 'pending-day-held', by: L(zero) }, { key: L(zero), error: 'invalid-price' }] })
  })

  test('a refused day stops the run\'s later days (not-run)', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const zero = await t.pending({ shares: 3, price: 0n })
    const next = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n })
    const res = await p.press({ [A_DAY]: { take: [L(zero)] }, [A_NEXT]: { take: [L(next)] } })
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[A_DAY, 'refused'], [A_NEXT, 'not-run']])
    expect(await p.status(next)).toBe('pending')
  })

  test('another write between the read and the press makes the day stale and stops the later days', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending(BUY_12)
    const next = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n })
    const body = await p.bodyOf({ [A_DAY]: { take: [L(row)] }, [A_NEXT]: { take: [L(next)] } })
    await t.fill('buy', 1, 300_000n, A_DAY)
    const before = structuredClone(t.f.ib.fills)
    const res = await p.pressBody(body)
    expect(res.days.map((d) => [d.day, d.status])).toEqual([[A_DAY, 'stale'], [A_NEXT, 'not-run']])
    expect(day0(res).refused).toEqual([{ key: L(row), error: 'pending-view-changed' }])
    expect(t.f.ib.fills).toEqual(before)
    expect(await p.status(row)).toBe('pending')
  })

  test('two presses of one row at once are serialised by the run lock: the second reads the row only after the first has written, and is stale', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending({ shares: 5, price: 310_000n })
    const body = await p.bodyOf({ [A_DAY]: { take: [L(row)] } })
    const repo = t.f.repos.ibPendingRepo
    const { listForRun, writeDay } = repo
    const events: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let writes = 0
    repo.listForRun = (...a: Parameters<typeof listForRun>) => { events.push('read'); return listForRun.apply(repo, a) }
    repo.writeDay = async (...a: Parameters<typeof writeDay>) => {
      events.push('write:start')
      if (writes++ === 0) await gate
      const ids = await writeDay.apply(repo, a)
      events.push('write:end')
      return ids
    }
    try {
      const first = p.pressBody(body)
      const second = p.pressBody(body)
      // The first press holds its write open while the second one runs as far as it can.
      while (!events.includes('write:start')) await new Promise((r) => setTimeout(r, 1))
      await new Promise((r) => setTimeout(r, 30))
      expect(events.slice(events.indexOf('write:start'))).toEqual(['write:start'])
      release()
      const results = [await first, await second]
      expect(events.slice(events.indexOf('write:start'), events.indexOf('write:end') + 1)).toEqual(['write:start', 'write:end'])
      expect(events.slice(events.indexOf('write:end') + 1)).toContain('read')
      expect(events.filter((e) => e === 'write:end')).toHaveLength(1)
      expect(day0(results[0]!)).toMatchObject({ status: 'done', booked: 1 })
      expect(day0(results[1]!)).toMatchObject({ status: 'stale', booked: 0, refused: [{ key: L(row), error: 'pending-view-changed' }] })
    } finally {
      repo.listForRun = listForRun
      repo.writeDay = writeDay
    }
    expect(t.f.ib.fills.filter((f) => f.source === 'capture')).toHaveLength(1)
    expect(t.f.ib.fills).toHaveLength(2)
    expect(await p.status(row)).toBe('confirmed')
  })

  test('a row after a closed run\'s close date is greyed run-closed, and a tick on it makes the day stale', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n })
    await t.f.repos.ibRunRepo.updateStatus(t.runId, 'closed', null, A_DAY)
    const res = await p.press({ [A_NEXT]: { take: [L(row)] } })
    expect(day0(res)).toMatchObject({ status: 'stale', refused: [{ key: L(row), error: 'pending-view-changed' }] })
    expect(await p.status(row)).toBe('pending')
  })

  test('a tick on a row that is not shown, or that is greyed, makes the day stale', async () => {
    const t = await threeDays()
    const p = pressTools(t)
    const row = await t.pending(BUY_12)
    const body = await p.bodyOf({ [A_DAY]: { take: [L(row)] } })
    body.groups[0]!.take = [{ key: L(row + 99) }]
    expect(day0(await p.pressBody(body))).toMatchObject({ status: 'stale', refused: [{ key: L(row + 99), error: 'pending-view-changed' }] })
    const kept = await p.bodyOf({ [A_DAY]: { take: [L(row)] } })
    kept.groups[0]!.keep = [L(row)]
    kept.groups[0]!.take = []
    expect(day0(await p.pressBody(kept)).status).toBe('stale')
    expect(await p.status(row)).toBe('pending')
  })
})
