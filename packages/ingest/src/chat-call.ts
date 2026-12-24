import { maskKey } from './mask-key';
import { readCapped } from './read-capped';

export type ChatFailure = { ok: false; reason: 'http' | 'incompatible'; detail: string };
export type ChatReply = { ok: true; json: any } | ChatFailure;

const MAX_OK_BODY = 1_048_576;
const MAX_ERROR_BODY = 65_536;
const MAX_ERROR_MESSAGE = 200;

const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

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

// One line, key masked before the cap. The service's own punctuation stays: the detail ends the "Original error" line.
export function normalizeErrorText(text: string, apiKey: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const msg = maskKey(collapsed, apiKey);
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

export type JsonReply = { ok: true; json: any } | (ChatFailure & { status?: number });

/** One request to `{baseUrl}{path}` with the key as a bearer, answered as the parsed JSON body or the failure word and its detail; a refusal also reports its HTTP status. A body makes it a POST. */
export async function requestJson(
  cfg: { baseUrl: string; apiKey: string },
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<JsonReply> {
  const post = body !== undefined;
  const headers: Record<string, string> = post ? { 'Content-Type': 'application/json' } : {};
  if (cfg.apiKey !== '') headers.Authorization = `Bearer ${cfg.apiKey}`;
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method: post ? 'POST' : 'GET',
      headers,
      ...(post ? { body: JSON.stringify(body) } : {}),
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
    return { ok: false, reason: 'http', detail: visionErrorDetail(res.status, errBody, cfg.apiKey), status: res.status };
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

/** One POST to `{baseUrl}/chat/completions`; the one request and failure path of the extractor and the probe. */
export async function postChat(
  cfg: { baseUrl: string; apiKey: string },
  body: unknown,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ChatReply> {
  const reply = await requestJson(cfg, '/chat/completions', body, fetchImpl, signal);
  return reply.ok ? reply : { ok: false, reason: reply.reason, detail: reply.detail };
}

/** `call`'s answer, or `'aborted'` when the signal aborts first or has aborted; an aborted signal makes no call. */
export async function untilAbort<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T | 'aborted'> {
  if (signal.aborted) return 'aborted';
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<'aborted'>((resolve) => {
    onAbort = () => resolve('aborted');
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const answer = await Promise.race([call(), aborted]);
    // a fetch that threw because of the abort reads as a transport failure; the abort is what happened
    return signal.aborted ? 'aborted' : answer;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/** The failure a 200 body states, or null: a gateway that reports its failure with status 200 refused the request, so say what it said. */
export function statedFailure(json: any, apiKey: string): ChatFailure | null {
  const stated = pickStatedError(json);
  const msg = stated === undefined ? '' : normalizeErrorText(stated, apiKey);
  return msg === '' ? null : { ok: false, reason: 'http', detail: `http 200: ${msg}` };
}

/** The reply's first message, or the failure. */
export function replyMessage(json: any, apiKey: string): { ok: true; message: any } | ChatFailure {
  const message = json?.choices?.[0]?.message;
  if (typeof message === 'object' && message !== null) return { ok: true, message };
  return statedFailure(json, apiKey) ?? { ok: false, reason: 'incompatible', detail: 'no content' };
}
