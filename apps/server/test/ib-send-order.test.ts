import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendWaitingOrders, type IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { json, loginAs, makeDeps } from './http-fakes'
import { A_DAY, A_START, DAY_ORDERS, assumedKit, assumedRun } from './ib-assumed-fixture'
import { IB_TODAY, ibDaySetup, silence, priceOfToday } from './ib-day-fixture'
import { AT_09_40, waiting, type Setup } from './ib-expected-split-fixture'
import { deferred, tick } from './deferred'

const PRE = 1_010_000n
const ticks = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }

/** The first send waits for `release`; every later one goes out at once. `texts` is what the chat got, in order. */
function gatedFirst() {
  const texts: string[] = []
  const { promise: gate, release } = deferred()
  let calls = 0
  const send = async (_chat: string, text: string) => {
    if (calls++ === 0) await gate
    texts.push(text)
  }
  return { texts, release, send, started: () => calls > 0 }
}

const sender = (s: Setup): IbWaitingSendDeps => ({
  repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: () => AT_09_40(), fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d),
})

describe('one run\'s messages arrive in the order of their rows', () => {
  test('a skip message and the orders a dismissal sends right after it arrive skip first', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: PRE })
      const out = gatedFirst()
      s.deps.send = out.send
      const pass = runIbMorning(s.deps, { kind: 'retry' })
      for (let i = 0; i < 200 && !out.started(); i++) await Promise.resolve()
      expect(out.started()).toBe(true)
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped']) // the skip is logged, its message is in flight

      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      const dismissal = sendWaitingOrders(sender(s), 'TQQQ', [], 'a dismissal')
      await ticks()
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning']) // the orders are logged at once
      expect(out.texts).toEqual([]) // and wait for the skip's message

      out.release()
      await pass
      expect(await dismissal).toEqual(new Set([s.runId]))
      expect(out.texts).toHaveLength(2)
      expect(out.texts[0]).not.toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(out.texts[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
    } finally {
      restore()
    }
  })

  test('a skip whose text cannot be built still lets the next message of the run go out at once', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: PRE })
      let broken = true
      Object.defineProperty(s.deps, 'digestLang', { get: () => { if (broken && s.f.ib.logs.some((l) => l.kind === 'skipped')) throw new Error('the catalog broke'); return 'en' } })
      await expect(runIbMorning(s.deps, { kind: 'retry' })).rejects.toThrow('the catalog broke')
      broken = false
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      expect(s.sent).toEqual([])
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      expect(await sendWaitingOrders(sender(s), 'TQQQ', [], 'a dismissal')).toEqual(new Set([s.runId]))
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
    } finally {
      restore()
    }
  })

  test('a pass\'s morning message and a "Resend" of it arrive in row order (201.5)', async () => {
    const restore = silence()
    try {
      // 100 shares held, Monday's orders sent and its close stored.
      const s = await ibDaySetup({}, { runs: 0, premarket: 310_000n })
      const runId = await assumedRun(s.f)
      const kit = assumedKit(s.f, runId)
      await kit.fill('buy', 100, 315_000n, A_START)
      await kit.sent(A_DAY, DAY_ORDERS)
      await kit.close(A_DAY, 310_200n, 318_000n)
      const today = () => s.f.ib.logs.filter((l) => l.tradeDate === IB_TODAY).map((l) => l.kind)
      const out = gatedFirst()
      s.deps.send = out.send
      s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`) // 10:00 New York
      const app = createApp({ ...makeDeps(s.f), allowedChatIds: ['c1'], send: out.send, now: s.deps.now, today: s.deps.today })
      const auth = await loginAs(app)

      const pass = runIbMorning(s.deps, { kind: 'early' })
      for (let i = 0; i < 200 && !out.started(); i++) await Promise.resolve()
      expect(out.started()).toBe(true)
      expect(today()).toEqual(['morning']) // logged, its message in flight

      const resending = app.request(`/api/ib/runs/${runId}/resend`, { method: 'POST', headers: { ...json, ...auth }, body: '{}' })
      await ticks()
      for (let i = 0; i < 200 && today().length < 2; i++) await tick(1)
      expect(today()).toEqual(['morning', 'resend'])
      expect(out.texts).toEqual([])

      out.release()
      await pass
      const res = await resending
      expect(res.status).toBe(200)
      expect(out.texts).toHaveLength(2)
      expect(out.texts[1]).toBe(out.texts[0])
      expect(today()).toEqual(['morning', 'resend'])
    } finally {
      restore()
    }
  })
})
