import { postChat, replyMessage, untilAbort } from './chat-call';

export interface ProbeConfig { baseUrl: string; apiKey: string; model: string }
export type ProbeResult =
  | { ok: true; ms: number; model: string | null }
  | { ok: false; reason: 'http' | 'incompatible' | 'timeout'; detail: string };

export const PROBE_TIMEOUT_DETAIL = 'vision timed out';

/** One minimal text call to the vision API, with the extractor's request and failure words. The signal's abort is the time limit: a call still hanging then is a `timeout`. */
export async function probeVision(cfg: ProbeConfig, fetchImpl: typeof fetch, signal: AbortSignal): Promise<ProbeResult> {
  const body = { model: cfg.model, max_tokens: 5, messages: [{ role: 'user', content: 'Reply with OK.' }] };
  const started = performance.now();
  const reply = await untilAbort(signal, () => postChat(cfg, body, fetchImpl, signal));
  if (reply === 'aborted') return { ok: false, reason: 'timeout', detail: PROBE_TIMEOUT_DETAIL };
  if (!reply.ok) return reply;
  const got = replyMessage(reply.json, cfg.apiKey);
  if (!got.ok) return got;
  const echoed = reply.json?.model;
  return { ok: true, ms: Math.round(performance.now() - started), model: typeof echoed === 'string' && echoed.trim() !== '' ? echoed.trim() : null };
}
