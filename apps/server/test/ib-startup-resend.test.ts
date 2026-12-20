import { describe, expect, spyOn, test } from 'bun:test'
import { nyNowOf } from '../src/domain/ib/order-day'
import { logIbPlan } from '../src/domain/ib/resend'
import { runIbMorning } from '../src/pipeline/ib-day'
import { runIbStartupPass } from '../src/pipeline/ib-startup'
import { runIbStartupResend } from '../src/pipeline/ib-startup-resend'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { deferred } from './deferred'

const REPLACE = 'These replace the orders sent earlier today.'
const at = (hhmm: string, day = IB_TODAY) => () => new Date(`${day}T${hhmm}:00-05:00`)
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 30))])
const ticks = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }
const kinds = (s: Awaited<ReturnType<typeof ibDaySetup>>) => s.f.ib.logs.map((r) => r.kind)

/** A run whose morning orders went out at 10:00 and whose plan then changed (a fill booked while the server was down); the clock is the given time. */
async function sentThenChanged(clock = '10:00') {
  const s = await ibDaySetup({ now: at('10:00') })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
  await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
  s.deps.now = at(clock)
  return s
}

describe('the start-up check: its window', () => {
  test('outside before 04:30, at or after the close (16:00, 13:00 on 2026-12-24), and on a closed day', async () => {
    const s = await sentThenChanged()
    for (const now of [at('04:29'), at('16:00'), at('18:00'), at('13:00', '2026-12-24'), at('13:30', '2026-12-24'), at('10:00', '2026-12-12')]) {
      s.deps.now = now
      expect(await runIbStartupResend(s.deps)).toBe('outside')
    }
    expect(kinds(s)).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)

    s.deps.now = at('12:59', '2026-12-24') // inside the early-close day's window: the check runs (nothing was sent that day, so nothing goes)
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 0 })
  })

  test.each(['04:30', '15:30', '15:59'])('runs at %s (the cutoff of the passes does not end it)', async (clock) => {
    const s = await sentThenChanged(clock)
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 1 })
    expect(kinds(s)).toEqual(['morning', 'resend'])
    expect(s.sent[1]!.split('\n')[1]).toBe(REPLACE)
  })

  test('logs its line once for a check it ran and none for one outside', async () => {
    const s = await sentThenChanged()
    const lines: string[] = []
    expect(await runIbStartupResend(s.deps, (m) => lines.push(m))).toEqual({ sent: 1 })
    expect(await runIbStartupResend(s.deps, (m) => lines.push(m))).toEqual({ sent: 0 }) // the same orders now
    s.deps.now = at('04:00')
    expect(await runIbStartupResend(s.deps, (m) => lines.push(m))).toBe('outside')
    expect(lines).toEqual(['ib orders (start-up check): 1 sent again', 'ib orders (start-up check): 0 sent again'])
  })
})

describe('the start-up check: what it sends', () => {
  test('a run sent today whose final plan now differs is sent once with the replace head', async () => {
    const s = await sentThenChanged()
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 1 })
    expect(kinds(s)).toEqual(['morning', 'resend'])
    expect(s.f.ib.logs[1]!.delivery).toBe('telegram')
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]!.split('\n')[1]).toBe(REPLACE)
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 0 }) // once
    expect(s.sent).toHaveLength(2)
  })

  test('same, nothing sent today, provisional or blocked: nothing', async () => {
    const s = await ibDaySetup({ now: at('10:00') }) // TQQQ: its close and reference are stored, nothing was sent today
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })

    const sameId = await addIbRun(s.f, 'SOXL', 'So') // its day's orders were sent and are the plan's
    await seedCloses(s.f, 'SOXL', [[IB_PREV, 100_000n]])
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'SOXL', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    const logged = await logIbPlan((await s.f.repos.ibRunRepo.get(sameId))!, 'en', { repos: s.f.repos, now: nyNowOf(s.deps) })
    if (logged === 'blocked') throw new Error('the plan is blocked')
    logged.turn.done()
    s.f.ib.logs.find((r) => r.id === logged.logId)!.kind = 'morning'

    const stale = { tradeDate: IB_TODAY, kind: 'morning' as const, stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
    const provisionalId = await addIbRun(s.f, 'UPRO', 'Up') // a morning row that differs, but no reference price: the plan is provisional
    await seedCloses(s.f, 'UPRO', [[IB_PREV, 100_000n]])
    await s.f.repos.ibDayLogRepo.insert({ ...stale, runId: provisionalId })
    const blockedId = await addIbRun(s.f, 'SPXL', 'Sp') // a morning row that differs, but no last close: the plan is blocked
    await s.f.repos.ibDayLogRepo.insert({ ...stale, runId: blockedId })

    const before = s.f.ib.logs.length
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 0 })
    expect(s.f.ib.logs).toHaveLength(before)
    expect(s.sent).toEqual([])
  })

  test('a paused run is not checked', async () => {
    const s = await sentThenChanged()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 0 })
    expect(kinds(s)).toEqual(['morning'])
  })

  test('a typed fill and a reference that moved while down go out together as one replacement', async () => {
    const s = await sentThenChanged() // the typed fill is booked
    s.f.ib.refs[0]!.price = 103_000n // the rule-level difference: the stored reference of the day moved
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 1 })
    expect(kinds(s)).toEqual(['morning', 'resend'])
    expect(s.f.ib.logs[1]!.ordersJson).not.toBe(s.f.ib.logs[0]!.ordersJson)
    expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ ref: { price: '103000' } })
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]!.split('\n')[1]).toBe(REPLACE)
  })

  test('a run that throws is logged and the others go on, one after the other', async () => {
    const restore = silence()
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const s = await ibDaySetup({ now: at('10:00') })
      const second = await addIbRun(s.f, 'SOXL', 'So')
      await seedCloses(s.f, 'SOXL', [[IB_PREV, 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 2, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      for (const id of [s.runId, second]) await ibFill(s.f, id, 'buy', 9, 100_000n, IB_PREV)
      let first = true
      Object.defineProperty(s.deps, 'allowedChatIds', { get: () => { if (first) { first = false; throw new Error('the roster broke') } return ['c1'] } })
      expect(await runIbStartupResend(s.deps)).toEqual({ sent: 1 })
      expect(errors.mock.calls.some((c) => c[0] === 'ib orders (start-up check) run failed:' && (c[1] as { runId: number }).runId === s.runId)).toBe(true)
      expect(s.f.ib.logs.filter((r) => r.kind === 'resend').map((r) => r.runId)).toEqual([second])
    } finally {
      errors.mockRestore()
      restore()
    }
  })
})

// A pass that holds its morning message open: `release` lets it go out.
async function heldPass() {
  const s = await ibDaySetup({ now: at('10:00') })
  const out: string[] = []
  const { promise: gate, release } = deferred()
  let reached = false
  s.deps.send = async (_chat, text) => {
    reached = true
    await gate
    out.push(text)
  }
  const pass = runIbMorning(s.deps, { kind: 'early' })
  for (let i = 0; i < 200 && !reached; i++) await Promise.resolve()
  if (!reached) throw new Error('the pass never reached its send')
  return { ...s, out, release, pass }
}

describe('the start-up check after the start-up pass and beside a cron pass', () => {
  test('after the start-up pass nothing is sent twice', async () => {
    const s = await ibDaySetup({ now: at('10:00') })
    expect(await runIbStartupPass(s.deps)).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(await runIbStartupResend(s.deps)).toEqual({ sent: 0 })
    expect(s.sent).toHaveLength(1)
    expect(kinds(s)).toEqual(['morning'])
  })

  test('while a cron pass is busy the check neither waits for it nor doubles its message, and a replacement goes out behind it', async () => {
    const restore = silence()
    try {
      const t = await heldPass()
      expect(await settled(runIbStartupResend(t.deps))).toBe(true) // nothing differs from the pass's logged row: no wait, no message
      expect(kinds(t)).toEqual(['morning'])

      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV)
      const check = runIbStartupResend(t.deps)
      await ticks()
      for (let i = 0; i < 200 && t.f.ib.logs.length < 2; i++) await Promise.resolve()
      expect(kinds(t)).toEqual(['morning', 'resend']) // logged at once
      expect(t.out).toEqual([])
      expect(await settled(check)).toBe(false) // its message waits for the pass's

      t.release()
      await t.pass
      expect(await check).toEqual({ sent: 1 })
      expect(t.out).toHaveLength(2)
      expect(t.out[0]).not.toContain(REPLACE)
      expect(t.out[1]).toContain(REPLACE)
    } finally {
      restore()
    }
  })
})
