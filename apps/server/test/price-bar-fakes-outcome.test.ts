import { describe, test, expect } from 'bun:test'
import type { CollectOutcome } from '../src/market/price-bars'
import { candle } from './price-bar-fixture'
import { makePriceBarFakes } from './price-bar-fakes'

describe('the price bar fake: outcomes, the failed-run streak and the release stamp', () => {
  let clock = 1_000_000
  const setup = () => {
    clock = 1_000_000
    return makePriceBarFakes(() => clock).priceBarRepo
  }
  const rowOf = async (repo: ReturnType<typeof setup>, ticker: string) => (await repo.status(ticker))[0]
  const record = async (repo: ReturnType<typeof setup>, ticker: string, ...outcomes: CollectOutcome[]) => {
    for (const o of outcomes) await repo.tickers.recordOutcome(ticker, o)
  }

  test('failed and no-data grow the streak; stored and every held outcome reset it', async () => {
    const repo = setup()
    await repo.tickers.ensure('AAA', 'run')
    await record(repo, 'AAA', 'failed', 'no-data', 'failed')
    expect((await rowOf(repo, 'AAA'))!.failStreak).toBe(3)
    await record(repo, 'AAA', 'stored')
    expect((await rowOf(repo, 'AAA'))!.failStreak).toBe(0)
    await record(repo, 'AAA', 'failed', 'gap')
    expect((await rowOf(repo, 'AAA'))!.failStreak).toBe(0)
    for (const held of ['terms-changed', 'split-pending', 'splits-changed'] as const) {
      await record(repo, 'AAA', 'failed', 'failed')
      expect((await rowOf(repo, 'AAA'))!.failStreak).toBe(2)
      await record(repo, 'AAA', held)
      expect(await rowOf(repo, 'AAA')).toMatchObject({ failStreak: 0, lastOutcome: held })
    }
  })

  test('the outcome and its time are read back; a new row starts with none', async () => {
    const repo = setup()
    await repo.tickers.ensure('AAA', 'owner')
    expect(await rowOf(repo, 'AAA')).toMatchObject({ lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null })
    clock = 2_000_000
    await record(repo, 'aaa', 'failed')
    expect(await rowOf(repo, 'AAA')).toMatchObject({ lastOutcome: 'failed', lastOutcomeAt: 2_000_000, failStreak: 1 })
  })

  test('recordOutcome for an unknown ticker makes no row; status(ticker) answers that ticker only', async () => {
    const repo = setup()
    await record(repo, 'ZZZ', 'failed')
    expect(await repo.status()).toEqual([])
    await repo.tickers.ensure('BBB', 'run')
    await repo.tickers.ensure('AAA', 'run')
    expect((await repo.status('aaa')).map((r) => r.ticker)).toEqual(['AAA'])
    expect(await repo.status('ZZZ')).toEqual([])
    expect((await repo.status()).map((r) => r.ticker)).toEqual(['AAA', 'BBB'])
  })

  test('withSource answers the tickers of one source, ascending', async () => {
    const repo = setup()
    await repo.tickers.ensure('CCC', 'owner')
    await repo.tickers.ensure('AAA', 'owner')
    await repo.tickers.ensure('BBB', 'run')
    expect(await repo.tickers.withSource('owner')).toEqual(['AAA', 'CCC'])
    expect(await repo.tickers.withSource('sim')).toEqual([])
  })

  test('release stamps the time; hold and restart clear it', async () => {
    const repo = setup()
    await repo.tickers.hold('AAA')
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBeNull()
    clock = 3_000_000
    await repo.tickers.release('AAA')
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBe(3_000_000)
    await repo.tickers.hold('AAA')
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBeNull()
    await repo.tickers.release('AAA')
    await repo.tickers.hold('AAA')
    await repo.store('AAA', '30m', [candle('2026-12-03', 0)], '2026-12-04', '')
    expect(await repo.restart('AAA', '2026-12-05')).toBe('restarted')
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBeNull()
  })

  test('clearReleased clears only the value read', async () => {
    const repo = setup()
    await repo.tickers.hold('AAA')
    clock = 3_000_000
    await repo.tickers.release('AAA')
    await repo.tickers.clearReleased('AAA', 2_000_000)
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBe(3_000_000)
    await repo.tickers.clearReleased('aaa', 3_000_000)
    expect((await rowOf(repo, 'AAA'))!.releasedAt).toBeNull()
  })
})
