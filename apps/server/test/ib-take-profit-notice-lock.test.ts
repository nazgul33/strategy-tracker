import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { withRunLock } from '../src/domain/run-lock'
import { withdrawTakeProfits } from '../src/wire/ib-take-profit-notice'
import { ASSUMED_LINE, ORDERS, REACHED, THU, WED, setup, type Setup } from './ib-take-profit-fixture'
import { quietly } from './split-recorder-fixture'

const LOWERED = 515_000n
const CLOSE = 310_200n
const WITHDRAWN =
  'Tq (TQQQ): corrected price data no longer shows today\'s take-profit price $52.10 reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run\'s page.'

/** The stored 10:00 candle written again with another high (its close stays the same). */
const rewrite = (t: Setup, high: bigint) => {
  t.f.bars.rows.length = 0
  t.candle(WED, '10:00', 'regular', high, 5, CLOSE)
}

async function ready() {
  const t = await setup()
  await t.withOrders()
  t.candle(WED, '10:00', 'regular', REACHED, 5, CLOSE)
  return t
}

const runOf = async (t: Setup) => (await t.f.repos.ibRunRepo.get(t.runId))!

describe('the take-profit marks change under the run lock', () => {
  test('two steps started together tell one line and leave one mark', async () => {
    const t = await ready()
    const told = await Promise.all([t.step(), t.step()])
    expect(told[0] + told[1]).toBe(1)
    expect(t.sent).toEqual([ASSUMED_LINE('10:00', 'regular session')])
    expect(await t.marked()).toBe(true)
  })

  test('a withdrawal queued behind a step sees its mark and keeps it', async () => {
    const t = await ready()
    const run = await runOf(t)
    const [told, withdrawn] = await Promise.all([t.step(), withdrawTakeProfits(t.deps, run, [WED])])
    expect(told).toBe(1)
    expect(withdrawn).toBe(0)
    expect(t.sent).toEqual([ASSUMED_LINE('10:00', 'regular session')])
    expect(await t.marked()).toBe(true)
  })

  test('a withdrawal ahead of a step on a day no longer reached: one withdrawn line, no mark, nothing told', async () => {
    const t = await ready()
    expect(await t.step()).toBe(1)
    rewrite(t, LOWERED)
    t.at('11:03')
    const run = await runOf(t)
    const [withdrawn, told] = await Promise.all([withdrawTakeProfits(t.deps, run, [WED]), t.step()])
    expect(withdrawn).toBe(1)
    expect(told).toBe(0)
    expect(t.sent).toEqual([ASSUMED_LINE('10:00', 'regular session'), WITHDRAWN])
    expect(await t.marked()).toBe(false)
  })

  test('a told line that records nothing leaves no mark; a withdrawn one that records nothing puts the mark back', async () => {
    const t = await ready()
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    expect((await quietly(() => t.step())).out).toBe(0)
    expect(await t.marked()).toBe(false)

    t.f.repos.notificationRepo.insert = insert
    t.at('11:03')
    expect(await t.step()).toBe(1)
    expect(await t.marked()).toBe(true)

    rewrite(t, LOWERED)
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    const run = await runOf(t)
    expect((await quietly(() => withdrawTakeProfits(t.deps, run, [WED]))).out).toBe(0)
    expect(await t.marked()).toBe(true)

    t.f.repos.notificationRepo.insert = insert
    expect(await withdrawTakeProfits(t.deps, run, [WED])).toBe(1)
    expect(await t.marked()).toBe(false)
  })

  test('a withdrawn line whose mark cannot be put back does not stop the told line', async () => {
    const t = await setup()
    await t.withOrders()
    await t.close(WED, 310_200n, REACHED)
    t.at('17:03')
    expect(await t.step()).toBe(1)
    await t.close(WED, 310_200n, LOWERED)
    await t.sentAt(THU, '04:30', ORDERS)
    t.candle(THU, '10:00', 'regular', REACHED, 5, CLOSE)
    t.at('10:33', THU)
    const { insert } = t.f.repos.notificationRepo
    const { put } = t.f.repos.ibDayNoticeRepo
    t.f.repos.notificationRepo.insert = async (n) => {
      if (n.text.includes(`of ${WED} reached`)) throw new Error('database down')
      return insert(n)
    }
    t.f.repos.ibDayNoticeRepo.put = async (runId, date, kind) => {
      if (date === WED) throw new Error('database down')
      return put(runId, date, kind)
    }
    const before = t.sent.length
    const out = await quietly(() => t.step())
    expect(out.out).toBe(1)
    expect(t.sent.slice(before)).toHaveLength(2)
    expect(t.sent.at(-1)).toBe(ASSUMED_LINE('10:00', 'regular session'))
    expect(await t.marked(THU)).toBe(true)
  })

  test('while the line is being sent the mark is already claimed: a locked section run meanwhile sees it', async () => {
    const t = await ready()
    let open: () => void = () => {}
    const gate = new Promise<void>((r) => { open = r })
    let entered: () => void = () => {}
    const inSend = new Promise<void>((r) => { entered = r })
    t.deps.send = async (_chat, text) => { t.sent.push(text); entered(); await gate }
    const step = t.step()
    await inSend
    let timer: ReturnType<typeof setTimeout> | undefined
    let seen: boolean | string
    try {
      seen = await Promise.race([
        withRunLock(t.runId, () => t.marked()),
        new Promise<string>((r) => { timer = setTimeout(() => r('lock held through the send'), 1000) }),
      ])
    } finally {
      clearTimeout(timer)
      open()
    }
    expect(seen).toBe(true)
    expect(await step).toBe(1)
    expect(await t.marked()).toBe(true)
  })

  test('withdrawTakeProfits is called from no locked section', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.ts') || name.endsWith('.tsx')) files.push(path)
      }
    }
    const root = join(import.meta.dir, '..', '..', '..')
    walk(join(root, 'apps/server/src'))
    const own = 'apps/server/src/wire/ib-take-profit-notice.ts'
    const callers = files.map((p) => relative(root, p)).filter((p) => p !== own && readFileSync(join(root, p), 'utf8').includes('withdrawTakeProfits('))
    expect(callers).toEqual(['apps/server/src/wire/ib-after-closes.ts'])
    expect(readFileSync(join(root, callers[0]!), 'utf8')).not.toContain('withRunLock')
  })
})
