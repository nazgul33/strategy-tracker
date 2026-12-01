import type { Http } from '../api';
import { createIbApi } from '../api.ib';

/** An IB api over a fetch that answers every call with `status` and `body`; `calls` lists what it was sent. */
export function recorder(status = 200, body: unknown = { id: 4 }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
  };
  return { calls, api: createIbApi(http, { getToken: () => 't' }) };
}
