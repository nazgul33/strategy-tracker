// Typed client for the split hold routes of the MR and VR runs: GET /api/runs/:id/split, POST /api/runs/:id/split-answers and
// DELETE /api/runs/:id/split-answers/:answerId (apps/server/src/http/routes/run-splits.ts). The refusals are 409s whose codes are
// `split-held`, `split-answered`, `split-fills-after`, `split-stale`, `split-answer-used` and `split-not-held`. An answer also says what became
// of today's orders; a take-back says the shares the run counts.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';
import type { RunSplitViewDto, SplitAnswerBody, SplitAnswerResultDto } from './api.runsplits.types';

export type * from './api.runsplits.types';

export interface RunSplitsApi {
  get(runId: number): Promise<RunSplitViewDto>;
  answer(runId: number, body: SplitAnswerBody): Promise<SplitAnswerResultDto>;
  /** Resolves to the shares the run counts now. A 409 `split-answer-used` says the answer is no longer the newest, or the run changed after it. */
  takeBack(runId: number, answerId: number): Promise<number>;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** A 200 that is not the view (an empty or HTML body from a proxy) is a failed request, so the banner shows its error note. */
function isView(body: unknown): body is RunSplitViewDto {
  if (!isObject(body)) return false;
  const { hold, fillsAfter, prefill, answers } = body;
  return (hold === null || isObject(hold)) && Array.isArray(fillsAfter) && (prefill === null || isObject(prefill)) && Array.isArray(answers) && answers.every(isObject);
}

export function createRunSplitsApi(http: Http, opts: { getToken: () => string | null } = { getToken }): RunSplitsApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  return {
    get: async (runId) => {
      const body = await call<unknown>(http, `/api/runs/${runId}/split`, { headers: headers() });
      if (!isView(body)) throw new ApiError(200, 'http-200');
      return body;
    },
    answer: async (runId, body) => {
      const res = await call<{ answer?: unknown; today?: unknown }>(http, `/api/runs/${runId}/split-answers`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(body),
      });
      if (!isObject(res.answer) || !isObject(res.today)) throw new ApiError(201, 'http-201');
      return res as unknown as SplitAnswerResultDto;
    },
    takeBack: async (runId, answerId) => {
      const res = await call<{ shares: number }>(http, `/api/runs/${runId}/split-answers/${answerId}`, { method: 'DELETE', headers: headers() });
      return res.shares;
    },
  };
}

export const runSplitsApi = createRunSplitsApi((url, init) => fetch(url, init));
