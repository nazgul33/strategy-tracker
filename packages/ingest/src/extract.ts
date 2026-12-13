export interface VisionConfig { baseUrl: string; apiKey: string; model: string; maxTokens: number; today?: string }
export interface RawFill { side: 'buy' | 'sell'; ticker: string; shares: number; price: string; fee?: string; date?: string; orderType?: string; orderPrice?: string; orderedShares?: number; orderTime?: string }
// `accountShown`: whether the image shows an account number or an account holder's name (the owner then has the top of the image blacked
// out); null (or absent) when the reply gave no boolean, which is a failed privacy check and never the same as false.
// `refused`: how many rows the model returned that normalising or `validateFill` dropped (the rows it returned minus `fills`).
// Both are set by `extractFills` on a success and on an `empty` read; absent on the other failures.
export type ExtractResult =
  | { ok: true; fills: RawFill[]; accountShown?: boolean | null; refused?: number }
  | { ok: false; reason: 'http' | 'unparseable' | 'incompatible' | 'empty'; detail: string; accountShown?: boolean | null; refused?: number }

import { MPOP_FILL_EXTRACTION_PROMPT } from './prompt';
import { postChat, replyMessage } from './chat-call';

// The bounds keep a read figure inside what the books store: a price of 9 digits before the point, a fee whose cents fit INT.
const PRICE_RE = /^\d{1,9}(\.\d{1,4})?$/;
const FEE_RE = /^\d{1,7}(\.\d{1,4})?$/;
const SHARES_RE = /^\d+$/;
const ZERO_RE = /^0+(\.0+)?$/;
const ORDER_PRICE_RE = /^\d{1,9}(\.\d{1,4})?$/;
const MAX_ORDERED_SHARES = 1_000_000_000;
const ORDER_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export { MPOP_FILL_EXTRACTION_PROMPT, promptVersion } from './prompt';

export function validateFill(f: RawFill): boolean {
  if (!f || typeof f !== 'object') return false;
  if (f.side !== 'buy' && f.side !== 'sell') return false;
  if (!f.ticker || typeof f.ticker !== 'string') return false;
  if (typeof f.shares !== 'number' || !Number.isInteger(f.shares) || f.shares <= 0 || f.shares > MAX_ORDERED_SHARES) return false;
  if (typeof f.price !== 'string' || !PRICE_RE.test(f.price) || ZERO_RE.test(f.price)) return false;
  if (f.fee !== undefined && (typeof f.fee !== 'string' || !FEE_RE.test(f.fee))) return false;
  return true;
}

function normalizeSide(s: any): 'buy' | 'sell' | null {
  if (s === 'buy' || s === '매수') return 'buy';
  if (s === 'sell' || s === '매도') return 'sell';
  return null;
}

const stripCommas = (v: any): any => (typeof v === 'string' ? v.replace(/,/g, '') : v);

// A figure is read only from a string or a number; anything else (true, [5], {}) is junk.
const readNumeric = (v: any): string | null => (typeof v === 'string' || typeof v === 'number' ? String(stripCommas(v)) : null);

// mPOP shows overseas tickers with a trailing exchange code ("SOXL.N" = Nasdaq);
// runs and fills store the bare symbol. Only .N/.O/.A are stripped, so dotted
// tickers like "BRK.B" survive.
const EXCHANGE_SUFFIX_RE = /\.(N|O|A)$/i;

function normalizeFill(raw: any): RawFill | null {
  const side = normalizeSide(raw?.side);
  if (!side) return null;
  const ticker = typeof raw?.ticker === 'string' ? raw.ticker.trim().replace(EXCHANGE_SUFFIX_RE, '') : raw?.ticker;
  // shares, price and fee are read only from a string or a number; a fill with anything else there is dropped
  const sharesText = readNumeric(raw?.shares);
  const price = readNumeric(raw?.price);
  const fee = raw?.fee === undefined || raw?.fee === null ? undefined : readNumeric(raw.fee);
  // Number() would also read '0x10' and '1e3'; shares are digits only (thousands commas already stripped)
  if (typeof ticker !== 'string' || sharesText === null || !SHARES_RE.test(sharesText) || price === null || fee === null) return null;
  const f: RawFill = { side, ticker, shares: Number(sharesText), price };
  if (fee !== undefined) f.fee = fee;
  const date = typeof raw?.date === 'string' ? raw.date.trim() : undefined;
  if (date !== undefined && DATE_RE.test(date)) {
    const ts = Date.parse(date);
    // round-trip check: Date.parse silently rolls over calendar-invalid days (2026-02-30 -> 2026-03-02)
    if (!Number.isNaN(ts) && new Date(ts).toISOString().slice(0, 10) === date) f.date = date;
  }
  const orderType = typeof raw?.orderType === 'string' ? raw.orderType.trim() : '';
  if (orderType.length >= 1 && orderType.length <= 32) f.orderType = orderType;
  const orderPrice = readNumeric(raw?.orderPrice);
  if (orderPrice !== null && ORDER_PRICE_RE.test(orderPrice)) f.orderPrice = orderPrice;
  const orderedShares = Number(readNumeric(raw?.orderedShares));
  if (Number.isInteger(orderedShares) && orderedShares >= 1 && orderedShares <= MAX_ORDERED_SHARES) f.orderedShares = orderedShares;
  const orderTime = typeof raw?.orderTime === 'string' ? raw.orderTime.trim() : '';
  if (ORDER_TIME_RE.test(orderTime)) f.orderTime = orderTime;
  return f;
}

export async function extractFills(
  images: Array<{ base64: string; mime: string }>,
  cfg: VisionConfig,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ExtractResult> {
  if (!images || images.length === 0) {
    return { ok: false, reason: 'unparseable', detail: 'no images' };
  }
  const promptText = cfg.today ? `${MPOP_FILL_EXTRACTION_PROMPT}\nToday is ${cfg.today}. Resolve dates that omit the year against it.` : MPOP_FILL_EXTRACTION_PROMPT;
  const content: any[] = [{ type: 'text', text: promptText }];
  for (const img of images) {
    content.push({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } });
  }
  const body = {
    model: cfg.model,
    max_tokens: cfg.maxTokens,
    response_format: { type: 'json_object' },
    messages: [{ role: 'user', content }],
  };
  const reply = await postChat(cfg, body, fetchImpl);
  if (!reply.ok) return reply;
  const got = replyMessage(reply.json, cfg.apiKey);
  if (!got.ok) return got;
  const message = got.message;
  // A chat-completions reply without text (content null on a refusal or a token cut-off) is a
  // compatible API that gave no usable answer.
  const rawContent = message.content;
  if (typeof rawContent !== 'string') {
    return { ok: false, reason: 'unparseable', detail: 'no content' };
  }
  // strip fences + find first { ... last }
  let text = rawContent.trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first === -1 || last === -1 || last < first) {
    return { ok: false, reason: 'unparseable', detail: 'no json' };
  }
  text = text.slice(first, last + 1);
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'unparseable', detail: 'json parse failed' };
  }
  const arr = parsed?.fills;
  if (!Array.isArray(arr)) {
    return { ok: false, reason: 'unparseable', detail: 'missing fills' };
  }
  const normalized: RawFill[] = [];
  for (const r of arr) {
    const nf = normalizeFill(r);
    if (nf && validateFill(nf)) {
      if (nf.date && cfg.today && Math.abs(Date.parse(nf.date) - Date.parse(cfg.today)) > 45 * DAY_MS) delete nf.date;
      normalized.push(nf);
    }
  }
  // The answer is read whatever the fills are: a screenshot with no fill can still show the account. Only a JSON boolean counts.
  const accountShown = typeof parsed?.accountShown === 'boolean' ? parsed.accountShown : null;
  if (normalized.length === 0) {
    return { ok: false, reason: 'empty', detail: 'no valid fills', accountShown, refused: arr.length };
  }
  return { ok: true, fills: normalized, accountShown, refused: arr.length - normalized.length };
}
