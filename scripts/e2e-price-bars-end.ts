/**
 * The last step of the intraday candles e2e, on the day after the others (T2): a symbol the provider does not know (ZZZX: the fake
 * provider's 404) put on the owner's list, which fails in every request while the other tickers go on, is `no-candles`, and is named in
 * the first message of the day next to CNDC's `terms-changed` line and with the reason `unknown-symbol`; then taken off the list, where it reads
 * `not-collected` and keeps its row; and the state of each after a restart. It ends with the holds step (e2e-price-bars-holds.ts).
 */
import { checkPriceBarsHolds } from './e2e-price-bars-holds'
import { T2, type Story } from './e2e-price-bars-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkPriceBarsEnd(s: Story): Promise<void> {
  const { c, k } = s
  const states = async () => (await s.status()).map((r) => [r.ticker, r.state])

  // ---- 9. a symbol the provider does not know
  c.ok((await s.setTickers('cndb, cndc, cnde, cndd, zzzx')) === 200, "barTickers gains zzzx, a symbol the provider does not know -> 200")
  s.at(T2, '04:33:20')
  const sends9 = k.sends.length
  const from9 = k.provider.requests.length
  const r9 = await s.run()
  c.ok(r9.tickers === 6 && r9.failed === 1 && r9.stored === 4 && r9.held === 1 && r9.outcomes.ZZZX === 'no-data' && r9.outcomes.CNDC === 'terms-changed' && r9.backfilled === 0,
    `run at 04:33: ZZZX no-data (counted as failed), CNDC still terms-changed, the four others stored: ${JSON.stringify(r9)}`)
  c.ok(k.since(from9).includes('ZZZX 30m 5d') && k.since(from9).includes('CNDE 30m 5d'), `the other tickers are served around the failing one: ${k.since(from9)}`)
  c.ok(same(await states(), [['CNDA', 'ok'], ['CNDB', 'ok'], ['CNDC', 'terms-changed'], ['CNDD', 'ok'], ['CNDE', 'ok'], ['ZZZX', 'no-candles']]),
    'status route: ZZZX is no-candles, CNDC terms-changed, the others ok')
  const zzzx = (await s.status()).find((r) => r.ticker === 'ZZZX')
  c.ok(zzzx?.count30m === 0 && zzzx.count1h === 0 && zzzx.oldest30m === null && zzzx.newest30m === null, 'ZZZX has no candle')
  c.ok(zzzx?.why === 'unknown-symbol' && zzzx.hold === null, `ZZZX says why: the provider does not know the symbol (the newest run's no-data): ${JSON.stringify(zzzx)}`)
  c.ok(k.sends.length === sends9 + 1 && k.sends.at(-1) === `${k.notice('terms-changed', 'CNDC')}\n${k.notice('no-candles', 'ZZZX')}`,
    `the first message of the day has the terms-changed line and the no-candles line, in that order: ${JSON.stringify(k.sends.at(-1))}`)
  c.ok(same((await s.restartedStatus()).map((r) => [r.ticker, r.state]), [['CNDA', 'ok'], ['CNDB', 'ok'], ['CNDC', 'terms-changed'], ['CNDD', 'ok'], ['CNDE', 'ok'], ['ZZZX', 'no-candles']]),
    'after a restart ZZZX reads no-candles (its outcome is stored) and CNDC terms-changed')
  c.ok((await s.restartedStatus()).find((r) => r.ticker === 'ZZZX')?.why === 'unknown-symbol', 'and the stored outcome still gives the reason')

  // a later run of the same day: ZZZX asks for its 60d backfill, fails, uses up no place, and no second message goes out
  s.at(T2, '08:03:20')
  const from9b = k.provider.requests.length
  const r9b = await s.run()
  c.ok(k.since(from9b).includes('ZZZX 30m 60d') && r9b.failed === 1 && r9b.backfilled === 0 && k.sends.length === sends9 + 1, `run at 08:03: ZZZX asks for 60d again, no backfill is used up, no second message: ${k.since(from9b)}`)

  // ---- 10. taken off the list: its row stays and it reads not-collected
  c.ok((await s.setTickers('cndb, cndc, cnde, cndd')) === 200, 'barTickers without zzzx -> 200')
  const rows10 = await s.status()
  c.ok(same(rows10.map((r) => [r.ticker, r.state]), [['CNDA', 'ok'], ['CNDB', 'ok'], ['CNDC', 'terms-changed'], ['CNDD', 'ok'], ['CNDE', 'ok'], ['ZZZX', 'not-collected']]),
    `status route: ZZZX is not-collected and keeps its row, nothing else changed: ${JSON.stringify(rows10.map((r) => [r.ticker, r.state]))}`)
  const after10 = await s.restartedStatus()
  c.ok(after10.find((r) => r.ticker === 'ZZZX')?.state === 'not-collected', 'and after a restart')
  s.at(T2, '08:33:20')
  const from10 = k.provider.requests.length
  await s.run()
  c.ok(!k.since(from10).some((r) => r.startsWith('ZZZX')), 'the next run no longer asks for it')
  c.ok(k.provider.violations.length === 0, 'every request of the step asked for events=splits, and every candles request for includePrePost=true')
  c.ok(['ok', 'backfilling', 'behind', 'terms-changed', 'no-candles', 'not-collected'].every((st) => s.seen.has(st)), `the six states were each shown at least once: ${[...s.seen]}`)
  await checkPriceBarsHolds(s)
}
