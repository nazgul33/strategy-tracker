import { extractFills } from '@st/ingest';

import { VISION_TIMEOUT_DETAIL } from './capture-route-record';

type ExtractArgs = Parameters<typeof extractFills>;

// The timer settles the race first and then aborts the in-flight request.
export async function extractWithin(
  images: ExtractArgs[0],
  cfg: ExtractArgs[1],
  fetchImpl: typeof fetch | undefined,
  timeoutMs: number,
): Promise<Awaited<ReturnType<typeof extractFills>>> {
  const controller = new AbortController();
  const inner = fetchImpl ?? globalThis.fetch;
  const signalled = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    inner(input, { ...init, signal: controller.signal })) as typeof fetch;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: false; reason: 'http'; detail: string }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, reason: 'http', detail: VISION_TIMEOUT_DETAIL });
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([extractFills(images, cfg, signalled), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
