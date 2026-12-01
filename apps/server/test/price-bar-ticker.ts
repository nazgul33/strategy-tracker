// A ticker no other test run uses, for the DB suites that write `price_bar_tickers` rows: the time, the process and a counter,
// so that two test commands running at once cannot collide. At most 14 characters (a ticker is 16 at most).
let seq = 0

export function freshBarTicker(prefix: string, used: string[]): string {
  const stamp = Date.now().toString(36).slice(-6) + process.pid.toString(36).slice(-4) + (seq++).toString(36)
  const t = (prefix + stamp).toUpperCase()
  used.push(t)
  return t
}
