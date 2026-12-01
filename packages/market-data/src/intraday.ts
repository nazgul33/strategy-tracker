import { type ISODate } from '@st/calendar';
import { MarketDataError, type SplitEvent, epochToEtDate, notOkError, parseSplits, readJson, request, toMyriadths } from './provider';

export { epochToEtDate } from './provider';

export type BarSize = '30m' | '1h';
export type BarSession = 'pre' | 'regular' | 'post';

export interface IntradayBar {
  startAt: number;
  endAt: number;
  tradeDate: ISODate;
  session: BarSession;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
  volume: bigint;
}

const SIZE_SECONDS: Record<BarSize, number> = { '30m': 1800, '1h': 3600 };
const SESSIONS: BarSession[] = ['pre', 'regular', 'post'];

interface Window {
  session: BarSession;
  start: number;
  end: number;
}

// The session windows of the answer in epoch seconds, ascending; whatever is not a window is left out.
function windowsOf(result: any): Window[] {
  const periods = result?.meta?.tradingPeriods;
  if (!periods || typeof periods !== 'object') return [];
  const windows: Window[] = [];
  for (const session of SESSIONS) {
    const days: unknown = periods[session];
    if (!Array.isArray(days)) continue;
    for (const w of days.flat(2)) {
      if (typeof w?.start === 'number' && typeof w?.end === 'number' && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start < w.end) {
        windows.push({ session, start: w.start, end: w.end });
      }
    }
  }
  return windows.sort((a, b) => a.start - b.start);
}

// A price above 0 once written in myriadths; null for anything else.
function priceOf(x: unknown): bigint | null {
  if (typeof x !== 'number' || !Number.isFinite(x) || !Number.isFinite(x * 10000)) return null;
  const price = toMyriadths(x);
  return price > 0n ? price : null;
}

function volumeOf(x: unknown): bigint {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? BigInt(Math.round(x)) : 0n;
}

/**
 * The rows of a chart answer that sit on the grid of a session window (the window's start plus a whole number of
 * `size`) and carry all four prices, ascending by start. The grid is worked out in epoch seconds from the answer's own
 * windows; a row in no window, off the grid or with a missing price is left out, so is the row the provider adds
 * while a candle forms (stamped with the current second). Nothing here says whether a bar is over: see `finishedBars`.
 */
export function parseIntradayBars(json: unknown, size: BarSize): IntradayBar[] {
  const result: any = (json as any)?.chart?.result?.[0];
  const ts: unknown = result?.timestamp;
  const q = result?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !q) return [];
  const windows = windowsOf(result);
  if (windows.length === 0) return [];
  const sizeSeconds = SIZE_SECONDS[size];
  const byStart = new Map<number, IntradayBar>();
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    if (typeof t !== 'number' || !Number.isFinite(t)) continue;
    const window = windows.find((w) => w.start <= t && t < w.end);
    if (!window || (t - window.start) % sizeSeconds !== 0) continue;
    const open = priceOf(q.open?.[i]);
    const high = priceOf(q.high?.[i]);
    const low = priceOf(q.low?.[i]);
    const close = priceOf(q.close?.[i]);
    if (open === null || high === null || low === null || close === null) continue;
    byStart.set(t, {
      startAt: t,
      endAt: Math.min(t + sizeSeconds, window.end),
      tradeDate: epochToEtDate(window.start),
      session: window.session,
      open,
      high,
      low,
      close,
      volume: volumeOf(q.volume?.[i]),
    });
  }
  return [...byStart.values()].sort((a, b) => a.startAt - b.startAt);
}

/** The bars that are over at `now`: the clock alone decides, whatever the provider's answer says. */
export function finishedBars(bars: readonly IntradayBar[], now: Date): IntradayBar[] {
  return bars.filter((b) => b.endAt * 1000 <= now.getTime());
}

export async function fetchIntradayBars(
  ticker: string,
  size: BarSize,
  range: '5d' | '60d' | '730d',
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ bars: IntradayBar[]; splits: SplitEvent[] }> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${size}&range=${range}&includePrePost=true&events=splits`;
  const res = await request(url, fetchImpl);
  if (!res.ok) throw await notOkError(res, false);
  const json = await readJson(res);
  // 404 and an error object say the provider does not know the symbol; a result with no `timestamp` is a symbol it knows that has
  // no candle in the range (measured: FRCB, SBNY, GTII), an answer with no candle and not an error
  if (json?.chart?.error || typeof json?.chart?.result?.[0] !== 'object' || json.chart.result[0] === null) throw new MarketDataError('no-data');
  return { bars: parseIntradayBars(json, size), splits: parseSplits(json, ticker) };
}
