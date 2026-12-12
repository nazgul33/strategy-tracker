import { parseUsd } from '@st/core/money';
import { isZone } from './zone';

/**
 * Formatting helpers for values coming off the API.
 *
 * Wire units (see apps/server/src/http/app.ts `jsonBig`):
 *  - `poolCents`, `cashCents`, `amountCents`, `fee` → integer **cents** (number)
 *  - `price`, `buyPrice`, `sellPrice`, `limitPrice` → bigint myriadths (1e-4 USD)
 *    serialized as **strings**, because they exceed JSON's safe integer range.
 * Nothing here ever goes through a float: cents are integers, prices stay strings
 * until a `bigint` is needed, and the one division (win rate) is display-only.
 */

const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Integer cents → `$1,234.50` (locale-independent: US dollars, US grouping). */
export function centsUsd(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  return usdFormatter.format(cents / 100);
}

/** Integer cents → `+$123.45` / `-$12.30`, for realized P&L. */
export function signedCentsUsd(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const text = usdFormatter.format(Math.abs(cents) / 100);
  if (cents > 0) return `+${text}`;
  if (cents < 0) return `-${text}`;
  return text;
}

/** Myriadths (as the API's decimal string) → `$226.81` — always two decimals. */
export function priceUsd(myriadths: string | number | null | undefined): string {
  if (myriadths === null || myriadths === undefined || myriadths === '') return '—';
  const whole = String(myriadths).trim();
  if (!/^-?\d+$/.test(whole)) return '—';
  const value = BigInt(whole);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const cents = (abs + 50n) / 100n; // myriadths → cents, half-up
  const dollars = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}$${groups(dollars)}.${frac}`;
}

/** Myriadths → 4-decimal string, for editing in a text input. */
export function priceInputValue(myriadths: string | number | null | undefined): string {
  if (myriadths === null || myriadths === undefined || myriadths === '') return '';
  const value = BigInt(String(myriadths));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const text = (abs / 10_000n).toString() + '.' + (abs % 10_000n).toString().padStart(4, '0');
  return negative ? `-${text}` : text;
}

/**
 * A price input → myriadths string, using the same parser as the API
 * (`parseUsd`), so the client rejects exactly what the server would reject.
 * `null` means "invalid input".
 */
export function priceToMyriadths(input: string): string | null {
  try {
    return parseUsd(input).toString();
  } catch {
    return null;
  }
}

/** USD text (e.g. `1,000.50`) → integer cents, or `null` when unparsable. */
export function usdTextToCents(input: string): number | null {
  try {
    const myriadths = parseUsd(input);
    const sign = myriadths < 0n ? -1n : 1n;
    const abs = myriadths < 0n ? -myriadths : myriadths;
    const cents = (abs + 50n) / 100n; // myriadths → cents, half-up
    return Number(sign * cents);
  } catch {
    return null;
  }
}

/** Integer cents → USD text for a number input, e.g. 123450 → `1234.50`. */
export function centsToUsdText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '';
  return (cents / 100).toFixed(2);
}

/** Basis points (integer ppm / 100) → `2.50%`. */
export function bpPercent(basisPoints: number | null | undefined): string {
  if (basisPoints === null || basisPoints === undefined || !Number.isFinite(basisPoints)) return '—';
  return `${(basisPoints / 100).toFixed(2)}%`;
}

/** Integer cost ppm → the bare three-decimal number an input holds, e.g. 700 → `0.070`; blank when not finite. */
export function costInputText(ppm: number): string {
  if (!Number.isFinite(ppm)) return '';
  return (ppm / 10_000).toFixed(3);
}

/**
 * Integer cost ppm → display text with its own percent sign: three decimals (700 → `0.070%`),
 * a fourth only when the rate is not a multiple of 10 ppm (705 → `0.0705%`), so the shown
 * rate times price times quantity is the fee shown. Integer math throughout, no float division;
 * a non-integer or negative rate falls back to `costInputText`.
 */
export function costPercentText(ppm: number | null | undefined): string {
  if (ppm === null || ppm === undefined || !Number.isFinite(ppm)) return '—';
  if (!Number.isInteger(ppm) || ppm < 0) return `${costInputText(ppm)}%`;
  const fraction = String(ppm % 10_000).padStart(4, '0');
  return `${(ppm - (ppm % 10_000)) / 10_000}.${ppm % 10 === 0 ? fraction.slice(0, 3) : fraction}%`;
}

/** Fraction (0..1) → `72.4%`; `null` when there is nothing to divide by. */
export function percent(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return '—';
  return `${(fraction * 100).toFixed(1)}%`;
}

/**
 * Gap percent (integer ppm / 10_000) → `2.5%`. `0` means "not set: the
 * strategy decides" → the catalog's default word; `null` → `—`.
 */
export function gapText(pct: number | null | undefined, t: (key: string) => string): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  if (pct === 0) return t('fmt.gapDefault');
  return `${pct}%`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Date value from the API → `YYYY-MM-DD`, shown exactly as the server wrote it.
 * No locale wording, and no `new Date()` round-trip: an untyped `new Date`
 * parses a bare `YYYY-MM-DD` as UTC midnight, which lands on the day before in
 * western browser timezones. Accepts the DATE wire format (`2026-01-05`) and
 * legacy locale-free datetimes (`2026-01-05 09:05:00`, `2026-01-05T09:05`);
 * `null`/garbage → `—`.
 */
export function isoDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})(?=$|[T ])/);
  return match ? match[1] : '—';
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per zone name, kept; a name that is no zone gets UTC. */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: isZone(timeZone) ? timeZone : 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    zoneFormatters.set(timeZone, formatter);
  }
  return formatter;
}

const STAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const STAMP_WITH_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})$/;

/**
 * Datetime value from the API → `YYYY-MM-DD HH:MM` in `timeZone` (an IANA name; UTC when it is none):
 *  - bare date (`2026-01-05`) → as-is, in every zone; a fake ` 00:00` would be a lie and a shift would move the day.
 *  - plain server stamps (`2026-01-05 09:05[:SS]`, `2026-01-05T09:05`) are UTC, not New York wall-clock times.
 *  - a stamp with `Z` or an offset is that instant.
 * `null`/garbage → `—`.
 */
export function isoDateTime(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '—';
  if (ISO_DATE.test(iso)) return iso;
  let date: Date;
  if (STAMP.test(iso)) date = new Date(`${iso.replace(' ', 'T')}Z`);
  else if (STAMP_WITH_ZONE.test(iso)) date = new Date(iso.replace(' ', 'T'));
  else return '—';
  if (Number.isNaN(date.getTime())) return '—';
  const part = Object.fromEntries(formatterFor(timeZone).formatToParts(date).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

const nyFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const NO_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** The zone code that follows a New York event time; it is not translated. */
export const ET = 'ET';

/** An ISO instant → `YYYY-MM-DD HH:MM` in New York wall-clock time, with no zone code; null for `—`. */
function nyStamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(NO_ZONE.test(iso) ? `${iso.replace(' ', 'T')}Z` : iso);
  if (Number.isNaN(date.getTime())) return null;
  const part = Object.fromEntries(nyFormatter.formatToParts(date).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

/**
 * An ISO instant (`…Z` or with an offset) → `YYYY-MM-DD HH:MM ET` in New York wall-clock time, whatever the browser's zone is.
 * A date-time with no zone (`2026-11-09T20:30:00`, `2026-11-09T20:30`) is read as UTC, so that every browser shows the same time.
 * `null`/empty/garbage → `—`.
 */
export function nyDateTime(iso: string | null | undefined): string {
  const stamp = nyStamp(iso);
  return stamp === null ? '—' : `${stamp} ${ET}`;
}

/** An ISO instant → `HH:MM ET`, the New York wall-clock time of `nyDateTime`. `null`/empty/garbage → `—`. */
export function nyClock(iso: string | null | undefined): string {
  const stamp = nyStamp(iso);
  return stamp === null ? '—' : `${stamp.slice(11)} ${ET}`;
}

/** An ISO instant → `YYYY-MM-DD`, the New York date of `nyDateTime`, with no zone code. `null`/empty/garbage → `—`. */
export function nyDate(iso: string | null | undefined): string {
  return nyStamp(iso)?.slice(0, 10) ?? '—';
}

/** `YYYY-MM-DD` for a Date, in the browser's local calendar. */
export function todayIso(local: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** Thousands grouping for a bigint dollar amount. */
function groups(value: bigint): string {
  const text = value.toString();
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
