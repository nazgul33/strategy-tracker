// Typed client for the run broker routes: GET /api/runs/:id/broker (an mPOP run answers `{ broker: null }`) and
// POST /api/runs/:id/broker/asks/:orderId, whose refusals are 400 `invalid to`, 404 `not found` and 409 `route-stale`.
import { getToken } from './api';
import { call, type Http } from './api.call';
import type { RouteAnswerDto, RunBrokerDto } from './api.runBroker.types';

export type * from './api.runBroker.types';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function createRunBrokerApi(http: Http = (url, init) => fetch(url, init)) {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  return {
    /** The run's broker, or null for an mPOP run: any answer without a `broker` object is null. */
    get: async (runId: number): Promise<RunBrokerDto | null> => {
      const body = await call<unknown>(http, `/api/runs/${runId}/broker`, { headers: headers() });
      return isObject(body) && isObject(body.broker) ? (body.broker as unknown as RunBrokerDto) : null;
    },
    /** Answers a routing ask: the order's fills go to this run, or to no run. The first answer wins (`answered: 'before'` otherwise). */
    answer: (runId: number, orderId: number, to: 'run' | 'personal'): Promise<RouteAnswerDto> =>
      call<RouteAnswerDto>(http, `/api/runs/${runId}/broker/asks/${orderId}`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ to }),
      }),
  };
}

export const runBrokerApi = createRunBrokerApi();
