import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { defaultIbSettings, IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { applyMigrations, getDb } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { dropOldTermsPrice } from '../src/domain/reference-price'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import type { DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { sendIbToday } from '../src/wire/ib-send-today'
import { resumeRun } from '../src/wire/run-resume'
import { openSplitEvents } from '../src/wire/split-events'
import { describeIf } from './db-gate'

// Far enough ahead that a run created on any clock is older than the split.
const PREV = '2028-02-09'
const DAY = '2028-02-10'

describeIf('db integration: the second list of a day', () => {
  let repos: ReturnType<typeof getRepos>
  let quiet: { mockRestore(): void }[] = []
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})]
  })
  afterAll(() => { for (const s of quiet) s.mockRestore() })

  /** A run holding 10 shares whose orders of DAY went out at 04:31 and were voided at 10:45 by a split he has not resumed from. */
  async function voided() {
    const ticker = `SL${Math.floor(Math.random() * 1e8)}`
    const runId = await repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), splits: 20, ticker, name: `ib-${ticker}`, costPpm: 0, startDate: PREV })
    await repos.ibFillRepo.insert({ runId, side: 'buy', shares: 10, price: 100_000n, fee: 0, filledOn: PREV, source: 'manual', orderKind: null, orderPrice: null })
    await repos.priceHistoryRepo.upsertClose({ ticker, tradeDate: PREV, close: 100_000n })
    let ms = 0
    const at = (hhmm: string) => { ms = nyInstant(DAY, hhmm) * 1000 }
    const sent: string[] = []
    let price = 100_000n
    const deps: DayDeps = {
      repos: { ...repos, settingsRepo: { ...repos.settingsRepo, getAll: async () => ({ [SPLIT_HOLD_FROM]: PREV, [SPLIT_PAUSE_FROM]: PREV }) } },
      today: () => DAY, now: () => new Date(ms),
      fetchLastClose: async () => ({ date: PREV, close: 100_000n }),
      fetchPriceOfToday: async () => ({ price, at: nyInstant(DAY, '04:30'), session: 'pre' }),
      crossCheck: async () => ({ agree: true }),
      send: async (_c, text) => { sent.push(text) },
      allowedChatIds: ['c1'], params: () => DEFAULT_MR_PARAMS, digestLang: 'en',
      persistClose: async () => {},
    }
    at('04:31')
    await runIbMorning(deps, { kind: 'early', only: runId })
    await repos.priceSplitRepo.recordOwner({ ticker, effectiveOn: DAY, numerator: 5, denominator: 4 })
    // as the owner's route does: the price of 04:31 is from before the split, and the source answers in its terms from here on
    price = 80_000n
    await dropOldTermsPrice(repos, ticker, DAY)
    at('10:45')
    await openSplitEvents(pauseDepsOf(deps), ticker)
    expect((await repos.ibDayCancelRepo.get(runId, DAY))?.by.cause).toBe('split')
    at('11:00')
    const resume = () => resumeRun({ ...pauseDepsOf(deps), splitHooks: { look: async () => {}, sendToday: (id) => sendIbToday(pauseDepsOf(deps), id) } }, runId)
    const morningRows = async () => (await repos.ibDayLogRepo.listForDate(runId, DAY)).filter((r) => r.kind === 'morning').length
    return { runId, sent, resume, morningRows }
  }

  test('a Resume fixes and sends one new list; the old parts stay as voided ones', async () => {
    const s = await voided()
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'sent', same: false } })
    expect(s.sent.at(-1)).toStartWith(`New orders for today`)
    expect(s.sent.at(-1)).toContain('They replace the list of 04:31.')
    expect(await repos.ibDayCancelRepo.get(s.runId, DAY)).toBeNull()
    expect((await repos.ibDayPlanRepo.full(s.runId, DAY)).map((p) => p.fixedAt)).toEqual([nyInstant(DAY, '11:00'), nyInstant(DAY, '11:00')])
    expect((await repos.ibDayPlanRepo.voidedParts(s.runId, DAY)).map((p) => [p.part, p.voided])).toEqual([['limit', 1], ['close', 1]])
    expect(await repos.ibDayPlanRepo.voidedDays(s.runId, PREV)).toEqual([{ tradeDate: DAY, liveSince: nyInstant(DAY, '11:00') }])
    expect(await s.morningRows()).toBe(2)
  })

  test('two resumes at once fix one list', async () => {
    const s = await voided()
    const n = s.sent.length
    await Promise.all([s.resume(), s.resume()])
    expect(s.sent).toHaveLength(n + 1)
    expect(await s.morningRows()).toBe(2)
    expect(await repos.ibDayPlanRepo.voidedParts(s.runId, DAY)).toHaveLength(2)
  })

  test('two writers of the new parts: one writes, the other is answered null', async () => {
    const s = await voided()
    const old = await repos.ibDayPlanRepo.full(s.runId, DAY)
    const parts = old.map(({ id: _id, ...p }) => ({ ...p, fixedAt: nyInstant(DAY, '11:00') }))
    const log = { runId: s.runId, tradeDate: DAY, kind: 'morning' as const, stateJson: '{}', explainJson: '[]', ordersJson: '[]', engineVersion: IB_ENGINE_VERSION }
    const answers = await Promise.all([1, 2].map(() => repos.ibDayPlanRepo.fix(parts, log, { again: true })))
    expect(answers.filter((a) => a !== null)).toHaveLength(1)
    expect(await repos.ibDayPlanRepo.voidedParts(s.runId, DAY)).toHaveLength(2)
    expect(await repos.ibDayPlanRepo.full(s.runId, DAY)).toHaveLength(2)
  })
})
