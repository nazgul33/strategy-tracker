import { requestJson, statedFailure, untilAbort } from './chat-call';
import { maskKey } from './mask-key';
import { PROBE_TIMEOUT_DETAIL } from './probe';

export type ModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; reason: 'http' | 'incompatible' | 'timeout' | 'no-list'; detail: string };

/** The vision server's model names from `GET {baseUrl}/models`, trimmed, once each and sorted; a name that holds the key is left out. The signal's abort is the time limit. */
export async function listModels(cfg: { baseUrl: string; apiKey: string }, fetchImpl: typeof fetch, signal: AbortSignal): Promise<ModelsResult> {
  const reply = await untilAbort(signal, () => requestJson(cfg, '/models', undefined, fetchImpl, signal));
  if (reply === 'aborted') return { ok: false, reason: 'timeout', detail: PROBE_TIMEOUT_DETAIL };
  if (!reply.ok) {
    const noList = reply.status === 404 || reply.status === 405;
    return { ok: false, reason: noList ? 'no-list' : reply.reason, detail: reply.detail };
  }
  const data: unknown = reply.json?.data;
  if (!Array.isArray(data)) return statedFailure(reply.json, cfg.apiKey) ?? { ok: false, reason: 'no-list', detail: 'no model list' };
  const ids = data.map((m) => (typeof m?.id === 'string' ? m.id.trim() : '')).filter((id) => id !== '' && maskKey(id, cfg.apiKey) === id);
  return { ok: true, models: [...new Set(ids)].sort() };
}
