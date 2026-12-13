import { maskKey } from './mask-key';
import { readCapped } from './read-capped';

export type ChatFailure = { ok: false; reason: 'http' | 'incompatible'; detail: string };
export type ChatReply = { ok: true; json: any } | ChatFailure;

const MAX_OK_BODY = 1_048_576;
const MAX_ERROR_BODY = 65_536;
const MAX_ERROR_MESSAGE = 200;

const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isSentenceEnd = (c: number) => c === 46 || c === 63 || c === 33; // . ? !
// A loop, not /[.?!]+$/: that regex backtracks quadratically on a long run of punctuation before other text.
function stripTrailingPunctuation(s: string): string {
  let end = s.length;
  while (end > 0 && isSentenceEnd(s.charCodeAt(end - 1))) end--;
  return s.slice(0, end).trim();
}

function pickStatedError(parsed: any): string | undefined {
  if (hasText(parsed?.error?.message)) return parsed.error.message;
  if (hasText(parsed?.error)) return parsed.error;
  if (hasText(parsed?.message)) return parsed.message;
  if (hasText(parsed?.detail)) return parsed.detail;
  return undefined;
}

function pickErrorMessage(body: string): string {
  try {
    return pickStatedError(JSON.parse(body)) ?? body;
  } catch {
    return body;
  }
}

// One line, key masked before the cap, no trailing sentence punctuation: the detail ends the
// "Original error" line, and a web bundle older than that line still places it in "— {detail}.".
export function normalizeErrorText(text: string, apiKey: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const msg = stripTrailingPunctuation(maskKey(collapsed, apiKey));
  const cps = [...msg];
  return cps.length > MAX_ERROR_MESSAGE ? `${cps.slice(0, MAX_ERROR_MESSAGE - 1).join('')}…` : msg;
}

function visionErrorDetail(status: number, body: string, apiKey: string): string {
  const msg = normalizeErrorText(pickErrorMessage(body), apiKey);
  return msg === '' ? `http ${status}` : `http ${status}: ${msg}`;
}

export function transportFailure(e: unknown, apiKey: string): ChatFailure {
  const text = String((e as { message?: unknown } | null)?.message ?? e);
  return { ok: false, reason: 'http', detail: normalizeErrorText(text, apiKey) || 'network error' };
}

/** One POST to `{baseUrl}/chat/completions`, answered as the parsed JSON body or the failure word and its detail; the one request and failure path of the extractor and the probe. */
export async function postChat(
  cfg: { baseUrl: string; apiKey: string },
  body: unknown,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ChatReply> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey !== '') headers.Authorization = `Bearer ${cfg.apiKey}`;
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    return transportFailure(e, cfg.apiKey);
  }
  if (!res.ok) {
    let errBody = '';
    try {
      errBody = (await readCapped(res, MAX_ERROR_BODY, { refuseOnLength: false })).text;
    } catch {}
    return { ok: false, reason: 'http', detail: visionErrorDetail(res.status, errBody, cfg.apiKey) };
  }
  try {
    if (res.body && typeof res.body.getReader === 'function') {
      const { text, over } = await readCapped(res, MAX_OK_BODY);
      if (over) return { ok: false, reason: 'incompatible', detail: 'response body too large' };
      return { ok: true, json: JSON.parse(text) };
    }
    return { ok: true, json: await res.json() };
  } catch (e) {
    // Only a parse failure says something about the API; a dropped or aborted read does not.
    if (e instanceof SyntaxError) return { ok: false, reason: 'incompatible', detail: 'response body not json' };
    return transportFailure(e, cfg.apiKey);
  }
}

/** The reply's first message, or the failure: a gateway that reports its failure with status 200 refused the request, so say what it said. */
export function replyMessage(json: any, apiKey: string): { ok: true; message: any } | ChatFailure {
  const message = json?.choices?.[0]?.message;
  if (typeof message === 'object' && message !== null) return { ok: true, message };
  const stated = pickStatedError(json);
  const msg = stated === undefined ? '' : normalizeErrorText(stated, apiKey);
  if (msg !== '') return { ok: false, reason: 'http', detail: `http 200: ${msg}` };
  return { ok: false, reason: 'incompatible', detail: 'no content' };
}
