import { promptVersion } from '@st/ingest';

import type { CallOutcome, NewVisionCall } from '../domain/vision-records-types';
import { brief } from './capture-queue-parts';
import { visionIsSet } from './capture-route';
import { extractWithin } from './capture-route-extract';
import { callOutcome } from './capture-route-record';
import { maskImage, NO_PRIVACY_ANSWER, UNDECODABLE } from './capture-mask';
import type { Img, MaskedImage } from './capture-mask';
import type { VisionNow } from './live-settings';

const DETAIL_MAX = 200;
const MODEL_MAX = 128;

export interface MaskCallDeps {
  getVision(): Promise<VisionNow>;
  today(): string;
  fetchImpl?: typeof fetch;
  /** Writes the record of the call and answers its id. */
  recordCall(c: NewVisionCall): Promise<number>;
}

/** Masks one Telegram photo: the vision call, its record, and the top band. `ok: false`: nothing may be kept. `imageHash`: the hash of the photo as it arrived, which the record carries. */
export type PhotoMasker = (image: Img, ctx: { runId: number | null; imageHash: string; onVision?: (limitMs: number) => void }) => Promise<MaskedImage>;

// The mask call is the read's prompt with its account answer used alone (the fills it returns are dropped): one call per photo,
// under the vision time limit, recorded as a `mask` call whatever its outcome. The record carries the hash of the photo as it
// arrived, which the parked row, the later read call and the capture carry too.
export function makePhotoMasker(deps: MaskCallDeps): PhotoMasker {
  return async (image, ctx) => {
    let vision: VisionNow;
    try {
      vision = await deps.getVision();
    } catch (e) {
      console.error('[capture] reading the vision settings for a mask call failed:', brief(e));
      return { ok: false, detail: 'vision settings unreadable' };
    }
    ctx.onVision?.(vision.timeoutMs);
    const record = async (outcome: CallOutcome, detail: string | null, ms: number): Promise<void> => {
      try {
        await deps.recordCall({
          source: 'telegram', purpose: 'mask', strategy: null, runId: ctx.runId, model: (vision.model ?? 'none').slice(0, MODEL_MAX),
          promptVersion: promptVersion(), outcome, detail: detail === null ? null : detail.slice(0, DETAIL_MAX), fills: 0, invalid: 0, ms, imageHash: ctx.imageHash,
        });
      } catch (e) {
        console.error('[capture] recording the mask call failed:', brief(e));
      }
    };
    if (!visionIsSet(vision)) {
      await record('not-configured', null, 0);
      return { ok: false, detail: 'vision not configured', notConfigured: true };
    }
    const startedAt = Date.now();
    const extract = await extractWithin(
      [image],
      { baseUrl: vision.baseUrl, apiKey: vision.apiKey ?? '', model: vision.model, maxTokens: 4096, today: deps.today() },
      deps.fetchImpl,
      vision.timeoutMs,
    );
    const ms = Date.now() - startedAt;
    // No privacy answer is a failed check, never "nothing to mask".
    const shown = extract.accountShown ?? null;
    if (shown === null) {
      const detail = extract.ok ? NO_PRIVACY_ANSWER : extract.detail;
      await record(extract.ok ? 'unparseable' : callOutcome(extract), detail, ms);
      return { ok: false, detail };
    }
    const masked = await maskImage(image, shown);
    if (!masked.ok) {
      await record('unparseable', UNDECODABLE, ms);
      return masked;
    }
    await record('ok', null, ms);
    return masked;
  };
}
