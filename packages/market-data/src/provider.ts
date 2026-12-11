import { type ISODate } from '@st/calendar';
import { MAX_SPLIT_PART } from '@st/core';

export class MarketDataError extends Error {
  kind: 'no-data' | 'http';
  constructor(kind: 'no-data' | 'http', message?: string) {
    super(message ?? kind);
    this.kind = kind;
  }
}

export interface SplitEvent {
  date: ISODate;
  numerator: number;
  denominator: number;
}

export { MAX_SPLIT_PART };

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** Two whole numbers in lowest terms for a ratio whose parts may be fractions; null when it cannot be written within MAX_SPLIT_PART or the parts are equal. */
export function normalizeSplitRatio(numerator: number, denominator: number): { numerator: number; denominator: number } | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  for (let scale = 1; scale <= 1_000_000; scale *= 10) {
    const n = Math.round(numerator * scale);
    const d = Math.round(denominator * scale);
    if (Math.abs(numerator * scale - n) > 1e-9 || Math.abs(denominator * scale - d) > 1e-9) continue;
    if (n < 1 || d < 1) return null;
    const divisor = gcd(n, d);
    const parts = { numerator: n / divisor, denominator: d / divisor };
    if (parts.numerator === parts.denominator) return null;
    if (parts.numerator > MAX_SPLIT_PART || parts.denominator > MAX_SPLIT_PART) return null;
    return parts;
  }
  return null;
}

export function toMyriadths(x: number): bigint {
  return BigInt(Math.round(x * 10000));
}

export function epochToEtDate(ts: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ts * 1000));
  const y = parts.find((p) => p.type === 'year')!.value;
  const m = parts.find((p) => p.type === 'month')!.value;
  const d = parts.find((p) => p.type === 'day')!.value;
  return `${y}-${m}-${d}`;
}

// 2100-01-01T00:00:00Z in epoch seconds: a split event dated later (or not a whole second) is not a date.
const MAX_SPLIT_DATE = 4_102_444_800;

// The split events of a chart answer, sorted by day; an event that cannot be used is logged and left out.
export function parseSplits(json: any, ticker: string): SplitEvent[] {
  const events = json?.chart?.result?.[0]?.events?.splits;
  if (!events || typeof events !== 'object') return [];
  const splits: SplitEvent[] = [];
  for (const ev of Object.values<any>(events)) {
    if (typeof ev?.date !== 'number' || !Number.isSafeInteger(ev.date) || ev.date < 0 || ev.date > MAX_SPLIT_DATE) {
      console.warn(`[market-data] ${ticker}: ignoring a split event without a date`);
      continue;
    }
    const date = epochToEtDate(ev.date);
    if (typeof ev.numerator !== 'number' || typeof ev.denominator !== 'number') {
      console.warn(`[market-data] ${ticker}: ignoring the split event of ${date}, it has no ratio`);
      continue;
    }
    const ratio = normalizeSplitRatio(ev.numerator, ev.denominator);
    if (!ratio) {
      console.warn(`[market-data] ${ticker}: ignoring the split event of ${date}, its ratio ${ev.numerator}:${ev.denominator} cannot be used`);
      continue;
    }
    splits.push({ date, ...ratio });
  }
  return splits.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export const REQUEST_TIMEOUT_MS = 15_000;

// Every request of the package has a time limit; a request that runs out is an 'http' error like any other failure.
export async function request(url: string, fetchImpl: typeof fetch, init?: Omit<RequestInit, 'signal'>): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (cause) {
    throw new MarketDataError('http', String(cause));
  }
}

// The body is read only on a non-OK answer and may not be JSON (an HTML error page).
export async function notOkError(res: Response, allowNoDataRange: boolean): Promise<MarketDataError> {
  const body: any = await res.json().catch(() => null);
  const error = body?.chart?.error;
  // An unknown or delisted symbol answers 404 "Not Found".
  if (res.status === 404 && error?.code === 'Not Found') return new MarketDataError('no-data');
  // A range wholly before the ticker's listing date answers 400 with this body.
  if (
    allowNoDataRange &&
    res.status === 400 &&
    typeof error?.description === 'string' &&
    error.description.startsWith("Data doesn't exist")
  ) {
    return new MarketDataError('no-data');
  }
  return new MarketDataError('http');
}

// The body of an OK answer. The time limit also runs while it is read, and a body that is not JSON (an HTML error page) is as good as no answer.
export async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch (cause) {
    throw new MarketDataError('http', String(cause));
  }
}
