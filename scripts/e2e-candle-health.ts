/**
 * The CHLT story (G11b, step 17 of the operator e2e): the health of one ticker's candle fetches, on the owner's list alone (CHLT), over Monday
 * 2027-11-01 to Wednesday 2027-11-03 (EDT; after the safe candles story's 2027-10-21), on a clock and a fake chart endpoint of its own
 * (e2e-price-bars-kit.ts), through the real candle job, repositories, notice and status route. The run lists are empty and the step has no split calendar.
 *   Mon  CHLT is stored (04:33) and backfilled (08:03); from 09:03 the chart answers 500: three failed runs still read `ok`, the fourth `failing`
 *        (why `request-failed`, one daily message, the same from a router built anew); the chart answers again: `ok`, the streak 0, no second message
 *   Tue  the past candles come back at 2 times: held, the day's message names CHLT under "terms changed"; in the stored terms again: released
 *   Wed  the 04:33 run's message says once that CHLT is stored again; a run at 05:03 sends nothing, and the release is no longer on record
 * It ends with the split calendar's refusal story (e2e-split-calendar-refusal.ts, step 18) and then deletes what both made.
 */
import { runPriceBars } from '../apps/server/src/pipeline/price-bars'
import { priceBarsRouter } from '../apps/server/src/http/routes/price-bars'
import { SPLIT_CALENDAR_REFUSAL } from '../apps/server/src/domain/split-calendar-refusal'
import type { HttpDeps } from '../apps/server/src/http/app'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { t } from '../packages/telegram/src/i18n'
import { checkSplitCalendarRefusal } from './e2e-split-calendar-refusal'
import { makeKit, only, type Pool, type Repos, type Story } from './e2e-price-bars-kit'
import { jsonOf, type E2eCtx } from './e2e-ctx'

const MON = '2027-11-01'
const TUE = '2027-11-02'
const WED = '2027-11-03'
const CH = 'CHLT'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What the story reads of the row: the stored outcome and streak, and whether a release is on record. */
async function stored(pool: Pool): Promise<{ outcome: string | null; streak: number; released: boolean }> {
  const [[row]] = (await pool.query('SELECT last_outcome, fail_streak, released_at FROM price_bar_tickers WHERE ticker = ?', [CH])) as [any[], unknown]
  return { outcome: row.last_outcome, streak: Number(row.fail_streak), released: row.released_at !== null }
}

/** `sent` is the morning digest's list of the script; the story keeps its own messages (`k.sends`). */
export async function checkCandleHealth(c: E2eCtx, dayDeps: DayDeps, http: HttpDeps, repos: Repos, _sent: readonly { text: string }[], pool: Pool): Promise<void> {
  const k = makeKit(dayDeps, repos, pool)
  k.deps.repos = { ...k.deps.repos, runRepo: only(k.deps.repos.runRepo, () => false), vrRunRepo: only(k.deps.repos.vrRunRepo, () => false), ibRunRepo: only(k.deps.repos.ibRunRepo, () => false) }
  // the job serves CHLT alone: no simulation has used a ticker lately as far as it can see (the earlier stories' tickers are not this provider's)
  const wired = k.deps.priceBars!
  k.deps.priceBars = { ...wired, repo: Object.create(wired.repo, { tickers: { value: Object.create(wired.repo.tickers, { simTickers: { value: async () => [] as string[] } }) } }) }
  const realToday = http.today
  const realNow = http.now
  const listBefore: string[] = (await jsonOf(await c.req('GET', '/settings', undefined, c.token))).barTickers
  const s: Story = {
    c, k, repos, pool, http,
    seen: new Set<string>(),
    at: (date, hms) => { k.at(date, hms); http.today = () => date; http.now = () => k.provider.clock.at },
    run: async () => {
      const res = await runPriceBars(k.deps)
      if (typeof res === 'string') throw new Error(`E2E FAILED: the candle run answered '${res}'`)
      if (k.provider.violations.length > 0) throw new Error(`E2E FAILED: the collector asked the provider wrongly: ${k.provider.violations.join('; ')}`)
      return res
    },
    status: async () => {
      const res = await c.req('GET', '/price-bars/status', undefined, c.token)
      c.ok(res.status === 200, 'GET /api/price-bars/status -> 200')
      const { tickers } = await jsonOf(res)
      for (const r of tickers) s.seen.add(r.state)
      return tickers
    },
    restartedStatus: async () => {
      const res = await priceBarsRouter(http).request('/price-bars/status')
      c.ok(res.status === 200, 'GET /api/price-bars/status after a restart -> 200')
      return (await jsonOf(res)).tickers
    },
    setTickers: async (list) => (await c.req('PUT', '/settings', { barTickers: list }, c.token)).status,
  }
  const row = async () => (await s.status()).find((r) => r.ticker === CH)!
  try {
    c.ok((await s.setTickers('chlt')) === 200, "barTickers is 'chlt' -> 200: CHLT is the only ticker the candle job collects")
    await monday(s, row)
    await tuesday(s, row)
    await wednesday(s)
    await checkSplitCalendarRefusal(s)
  } finally {
    // the clocks and the list go back first, then what the two stories made is deleted, whatever a step did
    http.today = realToday
    http.now = realNow
    try {
      await s.setTickers(listBefore.join(' '))
    } finally {
      await pool.query('DELETE FROM price_bars WHERE ticker = ?', [CH])
      await pool.query('DELETE FROM price_bar_tickers WHERE ticker = ?', [CH])
      await pool.query("DELETE FROM split_calendar WHERE ticker = ? OR ticker LIKE 'RFZ%'", [CH])
      await pool.query('DELETE FROM settings WHERE `key` = ?', [SPLIT_CALENDAR_REFUSAL])
    }
  }
  const left = await Promise.all([
    'SELECT COUNT(*) AS n FROM price_bars WHERE ticker = ?', 'SELECT COUNT(*) AS n FROM price_bar_tickers WHERE ticker = ?',
    "SELECT COUNT(*) AS n FROM split_calendar WHERE ticker = ? OR ticker LIKE 'RFZ%'", 'SELECT COUNT(*) AS n FROM settings WHERE `key` = ?',
  ].map(async (sql, i) => ((await pool.query(sql, [i === 3 ? SPLIT_CALENDAR_REFUSAL : CH])) as [{ n: unknown }[], unknown])[0][0]!.n))
  c.ok(left.every((n) => Number(n) === 0) && same((await jsonOf(await c.req('GET', '/settings', undefined, c.token))).barTickers, listBefore),
    "the story's candles, rows, refusal state and calendar entries are deleted, and the owner's list is as it was")
}

// ---- Monday: stored, backfilled, four failed runs, a recovery --------------------------------------------------------------------------------------
async function monday(s: Story, row: () => Promise<{ state: string; why: string | null }>): Promise<void> {
  const { c, k, repos, pool } = s
  s.at(MON, '04:33:20')
  const first = await s.run()
  c.ok(first.tickers === 1 && first.stored === 1 && first.failed === 0 && same(Object.keys(first.outcomes), [CH]) && k.sends.length === 0,
    `Mon 04:33: CHLT is stored from its 5-day answer, alone, and the run has nothing to say: ${JSON.stringify(first)}`)
  s.at(MON, '08:03:20')
  const back = await s.run()
  const marks = await repos.priceBarRepo.tickers.get(CH)
  c.ok(back.backfilled === 1 && back.stored === 1 && marks?.backfilled30m === true && marks.backfilled1h === true && (await row()).state === 'ok' && k.sends.length === 0,
    `Mon 08:03: the 60-day backfill is marked, CHLT is ok, no message: ${JSON.stringify(back)}`)

  k.provider.fail.add(CH)
  for (const [i, hms] of ['09:03:20', '09:33:20', '10:03:20'].entries()) {
    s.at(MON, hms)
    const run = await s.run()
    const now = await row()
    const marks = await stored(pool)
    c.ok(run.failed === 1 && run.outcomes[CH] === 'failed' && marks.outcome === 'failed' && marks.streak === i + 1 && now.state === 'ok' && k.sends.length === 0,
      `Mon ${hms.slice(0, 5)}: the chart answers 500, the stored outcome is failed and the streak ${i + 1}; the status route still reads ok, no message`)
  }
  s.at(MON, '10:33:20')
  const fourth = await s.run()
  const failing = await row()
  c.ok(fourth.failed === 1 && (await stored(pool)).streak === 4 && failing.state === 'failing' && failing.why === 'request-failed',
    `Mon 10:33: the fourth failed run in a row: the status route reads failing, why request-failed: ${JSON.stringify(failing)}`)
  c.ok(same(k.sends, [t('bars-failing', 'en', { tickers: CH })]), `the day's one message holds bars-failing with CHLT (04:33 and 08:03 had nothing to say): ${JSON.stringify(k.sends)}`)
  const restarted = (await s.restartedStatus()).find((r) => r.ticker === CH)!
  c.ok(restarted.state === 'failing' && restarted.why === 'request-failed', 'a status router built anew (as after a restart) answers the same: failing, request-failed')

  k.provider.fail.delete(CH)
  s.at(MON, '11:03:20')
  const healed = await s.run()
  const marks11 = await stored(pool)
  c.ok(healed.stored === 1 && healed.failed === 0 && (await row()).state === 'ok' && marks11.outcome === 'stored' && marks11.streak === 0 && k.sends.length === 1,
    `Mon 11:03: the chart answers again: stored, ok, the streak is 0, and no second message that day: ${JSON.stringify(healed)}`)
}

// ---- Tuesday: held for changed terms, then released ------------------------------------------------------------------------------------------
async function tuesday(s: Story, row: () => Promise<{ state: string; why: string | null }>): Promise<void> {
  const { c, k, pool } = s
  const before = k.sends.length
  k.provider.scale.set(CH, { before: TUE, factor: 2 })
  s.at(TUE, '08:03:20')
  const held = await s.run()
  c.ok(held.held === 1 && held.outcomes[CH] === 'terms-changed' && (await row()).state === 'terms-changed', `Tue 08:03: the past candles come back at 2 times: CHLT is held: ${JSON.stringify(held)}`)
  c.ok(same(k.sends.slice(before), [k.notice('terms-changed', CH)]), `the day's message names CHLT under bars-terms-changed: ${JSON.stringify(k.sends.slice(before))}`)

  k.provider.scale.delete(CH)
  s.at(TUE, '08:33:20')
  const released = await s.run()
  c.ok(released.held === 0 && released.outcomes[CH] === 'stored' && (await row()).state === 'ok' && (await stored(pool)).released && k.sends.length === before + 1,
    `Tue 08:33: the candles answer in the stored terms: CHLT is released and ok, the release is on record, no message yet: ${JSON.stringify(released)}`)
}

// ---- Wednesday: the release is told once ----------------------------------------------------------------------------------------------------------
async function wednesday(s: Story): Promise<void> {
  const { c, k, pool } = s
  const before = k.sends.length
  s.at(WED, '04:33:20')
  await s.run()
  const released = t('bars-released', 'en', { tickers: CH })
  c.ok(same(k.sends.slice(before), [released]), `Wed 04:33: the message holds bars-released with CHLT, once: ${JSON.stringify(k.sends.slice(before))}`)
  s.at(WED, '05:03:20')
  await s.run()
  c.ok(k.sends.length === before + 1 && !(await stored(pool)).released, 'Wed 05:03: nothing is sent, and the release is no longer on record (released_at is null)')
}
