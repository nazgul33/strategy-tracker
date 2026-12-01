import { type ISODate } from '@st/calendar';
import { MAX_SPLIT_PART, MarketDataError, readJson, request } from './provider';

export interface CalendarSplit {
  symbol: string;
  effectiveOn: ISODate;
  numerator: number | null;
  denominator: number | null;
  ratioText: string;
}

const NUMBER = /^(\d+)(?:\.(\d+))?$/;
const PERCENT = /^(\d+(?:\.\d+)?)\s*%$/;

// A decimal text as whole digits and the count of its decimals ('7.99' is 799 and 2).
function scaled(text: string): { digits: bigint; decimals: number } | null {
  const m = NUMBER.exec(text.trim());
  if (!m) return null;
  return { digits: BigInt(m[1]! + (m[2] ?? '')), decimals: (m[2] ?? '').length };
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function reduced(n: bigint, d: bigint): { numerator: number; denominator: number } | null {
  if (n < 1n || d < 1n) return null;
  const g = gcd(n, d);
  const max = BigInt(MAX_SPLIT_PART);
  if (n / g > max || d / g > max) return null;
  return { numerator: Number(n / g), denominator: Number(d / g) };
}

/** New shares for old ones in lowest terms; null for a text of another form or a part outside 1..1_000_000. */
export function parseSplitRatio(text: string): { numerator: number; denominator: number } | null {
  const trimmed = text.trim();
  const percent = PERCENT.exec(trimmed);
  if (percent) {
    // p% is 100 + p new shares for 100 old ones
    const p = scaled(percent[1]!);
    if (!p || p.digits === 0n) return null;
    const hundred = 100n * 10n ** BigInt(p.decimals);
    return reduced(hundred + p.digits, hundred);
  }
  const parts = trimmed.split(':');
  if (parts.length !== 2) return null;
  const a = scaled(parts[0]!);
  const b = scaled(parts[1]!);
  if (!a || !b) return null;
  const decimals = Math.max(a.decimals, b.decimals);
  return reduced(a.digits * 10n ** BigInt(decimals - a.decimals), b.digits * 10n ** BigInt(decimals - b.decimals));
}

// 'M/D/YYYY', with or without leading zeros; null for anything that is not a real calendar day.
function isoDay(text: string): ISODate | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as ISODate;
}

/** The rows of a complete answer; null when the body is not the list's JSON with at least one row. */
export function parseSplitCalendar(json: unknown): CalendarSplit[] | null {
  const body: any = json;
  if (body?.status?.rCode !== 200 || !Array.isArray(body?.data?.rows)) return null;
  const splits: CalendarSplit[] = [];
  for (const row of body.data.rows) {
    if (typeof row?.symbol !== 'string' || typeof row.ratio !== 'string' || typeof row.executionDate !== 'string') continue;
    const symbol = row.symbol.trim().toUpperCase();
    const effectiveOn = isoDay(row.executionDate);
    if (!symbol || !effectiveOn) continue;
    const ratio = parseSplitRatio(row.ratio);
    splits.push({ symbol, effectiveOn, numerator: ratio?.numerator ?? null, denominator: ratio?.denominator ?? null, ratioText: row.ratio });
  }
  return splits.length > 0 ? splits : null;
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

/** Every split with an effective date on or after `from`. Throws MarketDataError('http') for anything but a complete answer. */
export async function fetchSplitCalendar(from: ISODate, fetchImpl: typeof fetch = globalThis.fetch): Promise<CalendarSplit[]> {
  const res = await request(`https://api.nasdaq.com/api/calendar/splits?date=${from}`, fetchImpl, { headers: HEADERS });
  if (!res.ok) throw new MarketDataError('http', `the split list answered ${res.status}`);
  const splits = parseSplitCalendar(await readJson(res));
  if (!splits) throw new MarketDataError('http', 'the split list answer is not the list');
  return splits.filter((s) => s.effectiveOn >= from);
}
