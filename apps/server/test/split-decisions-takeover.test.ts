import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { notifySplitDecisions } from '../src/wire/split-decisions-notice'
import { setup } from './split-decisions-notice-fixture'

const MIN = 60_000
const START = Date.parse('2026-12-16T09:33:00Z')

let clock = START
const spies: { mockRestore(): void }[] = []
afterEach(() => { while (spies.length > 0) spies.pop()!.mockRestore() })

// One untold not-seen item whose broadcast waits on a gate; each send takes the next gate of `gates`.
async function hung() {
  const t = await setup({ owner: ['AAA'] })
  await t.seed('AAA')
  const e = t.entry('AAA', '2026-12-10')
  clock = START
  spies.push(spyOn(Date, 'now').mockImplementation(() => clock))
  const logs: string[] = []
  spies.push(spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) }))
  const gates: Promise<void>[] = []
  const release: (() => void)[] = []
  let sends = 0
  t.deps.send = async () => { await gates[sends++] }
  for (let i = 0; i < 2; i++) gates.push(new Promise<void>((r) => release.push(r)))
  const sendsMade = async (n: number) => { for (let i = 0; i < 100 && sends < n; i++) await Promise.resolve() }
  return { ...t, e, logs, release, sendsMade, sends: () => sends }
}

describe('a call of notifySplitDecisions that never finished', () => {
  test('a call within 30 minutes of a running one answers 0', async () => {
    const t = await hung()
    const first = notifySplitDecisions(t.deps)
    await t.sendsMade(1)
    clock = START + 30 * MIN
    expect(await notifySplitDecisions(t.deps)).toBe(0)
    expect(t.sends()).toBe(1)
    expect(t.logs).toEqual([])
    t.release[0]!()
    expect(await first).toBe(1)
  })

  test('a hung call is taken over after 30 minutes, and the old call ending does not free the new one', async () => {
    const t = await hung()
    const first = notifySplitDecisions(t.deps)
    await t.sendsMade(1)

    clock = START + 31 * MIN
    const second = notifySplitDecisions(t.deps) // the first is still hung: this one takes over and hangs in its own send
    await t.sendsMade(2)
    expect(t.sends()).toBe(2)
    expect(t.logs).toEqual([`[split-decisions] a call from ${new Date(START).toISOString()} never finished; starting a new one`])

    t.release[0]!() // the old call ends: its finally must leave the new call's guard alone
    expect(await first).toBe(1)
    t.e.askedAt = null // the item is untold again: a call that got past the guard would send it
    clock = START + 40 * MIN
    expect(await notifySplitDecisions(t.deps)).toBe(0)
    expect(t.sends()).toBe(2)

    t.release[1]!()
    expect(await second).toBe(1)
    expect(t.e.askedAt).not.toBeNull()
    // the guard is free now: an untold item is sent by the next call
    t.e.askedAt = null
    expect(await notifySplitDecisions(t.deps)).toBe(1)
    expect(t.sends()).toBe(3)
  })
})
