// Typed client for GET /api/dashboard (apps/server/src/http/routes/dashboard.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';
import type { OpenSplitDto, RowBlockDto, RunPauseCauseDto } from './api.splitpause.types';

export type DashboardStrategy = 'mean-reversion' | 'value-rebalancing' | 'infinite-buying';

const STRATEGIES: readonly DashboardStrategy[] = ['mean-reversion', 'value-rebalancing', 'infinite-buying'];

export interface DashboardRowDto {
  id: number;
  name: string;
  ticker: string;
  status: 'active' | 'paused';
  shares: number;
  /** myriadths as a string (jsonBig); null when shares is 0 or no close is stored */
  close: string | null;
  closeDate: string | null;
  closeMark: 'missing' | 'older' | null;
  /** null when closeMark is 'missing' or an MR or VR run has an open split */
  stockCents: number | null;
  cashCents: number;
  valueCents: number;
  waiting: number;
  /** the run's open split; an MR or VR row with shares then has no stock value, its value is its cash alone and its group is incomplete */
  splitHold?: OpenSplitDto | null;
  pauseCause?: RunPauseCauseDto;
  blocked: RowBlockDto | null;
  /** set only on a run whose books the server could not read: its amounts are 0 and it is not in the total */
  error?: 'books-unreadable';
}

export interface DashboardGroupDto {
  strategy: DashboardStrategy;
  totalCents: number;
  /** a shares-without-a-close row, the stock of a run with an open split or an unreadable run is left out of the total */
  incomplete: boolean;
  olderClose: boolean;
  runs: DashboardRowDto[];
}

export interface DashboardDto {
  today: string;
  closeDate: string | null;
  /** true when the newest close used is older than the close the page should have by now (today's from 17:30 New York on a trading day, otherwise the previous trading day's) */
  closesBehind: boolean;
  groups: [DashboardGroupDto, DashboardGroupDto, DashboardGroupDto];
}

export interface DashboardApi {
  get(): Promise<DashboardDto>;
}

/** A 200 that is not the dashboard (an empty or HTML body from a proxy) is a failed request, so the page shows its error card. */
function isDashboard(body: unknown): body is DashboardDto {
  if (typeof body !== 'object' || body === null) return false;
  const groups = (body as { groups?: unknown }).groups;
  return (
    Array.isArray(groups) &&
    groups.length === 3 &&
    groups.every(
      (g) =>
        typeof g === 'object' &&
        g !== null &&
        STRATEGIES.includes((g as { strategy?: DashboardStrategy }).strategy as DashboardStrategy) &&
        Array.isArray((g as { runs?: unknown }).runs),
    )
  );
}

export function createDashboardApi(http: Http, opts: { getToken: () => string | null } = { getToken }): DashboardApi {
  return {
    get: async () => {
      const headers: Record<string, string> = {};
      const token = opts.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const body = await call<unknown>(http, '/api/dashboard', { headers });
      if (!isDashboard(body)) throw new ApiError(200, 'http-200');
      return body;
    },
  };
}

export const dashboardApi = createDashboardApi((url, init) => fetch(url, init));
