// Typed client for the Infinite Buying simulator under /api/ib/sims (apps/server/src/http/routes/ib-sim.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { call, type Http } from './api.call';
import type { IbSimBody, IbSimDayDetailDto, IbSimDayDto, IbSimDto, IbSimListItemDto } from './api.ib.sim.types';

export type * from './api.ib.sim.types';

export interface IbSimApi {
  /** Newest first. */
  list(): Promise<IbSimListItemDto[]>;
  get(id: number): Promise<IbSimDto>;
  /** One page of a cycle's days, `total` being the cycle's number of days. */
  days(id: number, seq: number, offset: number, limit?: number): Promise<{ days: IbSimDayDto[]; total: number }>;
  day(id: number, date: string): Promise<IbSimDayDetailDto>;
  /** Reads the ticker's daily prices for the range (and the lead before it) and stores them. */
  dailyPrices(body: { ticker: string; from: string; to: string }): Promise<{ ok: true; count: number }>;
  run(body: IbSimBody): Promise<{ id: number }>;
  remove(id: number): Promise<void>;
}

export function createIbSimApi(http: Http, opts: { getToken: () => string | null } = { getToken }): IbSimApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  const get = <T>(url: string): Promise<T> => call<T>(http, url, { headers: headers() });
  const post = <T>(url: string, body: unknown): Promise<T> =>
    call<T>(http, url, { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
  const base = (id: number) => `/api/ib/sims/${id}`;

  return {
    list: () => get<IbSimListItemDto[]>('/api/ib/sims'),
    get: (id) => get<IbSimDto>(base(id)),
    days: (id, seq, offset, limit) => get<{ days: IbSimDayDto[]; total: number }>(`${base(id)}/cycles/${seq}/days?offset=${offset}${limit === undefined ? '' : `&limit=${limit}`}`),
    day: (id, date) => get<IbSimDayDetailDto>(`${base(id)}/days/${encodeURIComponent(date)}`),
    dailyPrices: (body) => post<{ ok: true; count: number }>('/api/ib/sims/daily-prices', { ticker: body.ticker, from: body.from, to: body.to }),
    run: (body) => post<{ id: number }>('/api/ib/sims', body),
    remove: (id) => call<unknown>(http, base(id), { method: 'DELETE', headers: headers() }).then(() => undefined),
  };
}

export const ibSimApi = createIbSimApi((url, init) => fetch(url, init));
