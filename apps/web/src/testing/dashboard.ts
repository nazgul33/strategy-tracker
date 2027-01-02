import type { DashboardDto, DashboardGroupDto, DashboardRowDto } from '../api.dashboard';

export const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';
export const MALFORMED = "The server's answer was not the dashboard. Try again; if it keeps failing, check the server log.";
export const MR = 'mean-reversion';
export const VR = 'value-rebalancing';
export const IB = 'infinite-buying';

export const SOXL: DashboardRowDto = {
  id: 1, name: 'SOXL main', ticker: 'SOXL', status: 'active', shares: 118, close: '361800', closeDate: '2026-11-25',
  closeMark: null, stockCents: 426924, cashCents: 2010510, valueCents: 2437434, waiting: 0, blocked: null,
};
export const TQQQ: DashboardRowDto = {
  id: 2, name: 'TQQQ swing', ticker: 'TQQQ', status: 'paused', shares: 95, close: '714000', closeDate: '2026-11-25',
  closeMark: null, stockCents: 678300, cashCents: 1705299, valueCents: 2383599, waiting: 2, blocked: null,
};
export const TQQQ_VR: DashboardRowDto = {
  id: 7, name: 'TQQQ VR', ticker: 'TQQQ', status: 'active', shares: 277, close: '714000', closeDate: '2026-11-25',
  closeMark: null, stockCents: 1977780, cashCents: 1212495, valueCents: 3190275, waiting: 2, blocked: null,
};
export const IDLE: DashboardRowDto = {
  id: 3, name: 'Idle', ticker: 'SOXL', status: 'active', shares: 0, close: null, closeDate: null,
  closeMark: null, stockCents: 0, cashCents: 100000, valueCents: 100000, waiting: 0, blocked: null,
};

export const NVDA_IB: DashboardRowDto = {
  id: 301, name: 'NVDA infinite', ticker: 'NVDA', status: 'active', shares: 9, close: '120000', closeDate: '2026-11-25',
  closeMark: null, stockCents: 10800, cashCents: 195100, valueCents: 205900, waiting: 0, blocked: null,
};

export const mrGroup: DashboardGroupDto = { strategy: MR, totalCents: 4821033, incomplete: false, olderClose: false, runs: [SOXL, TQQQ] };
export const vrGroup: DashboardGroupDto = { strategy: VR, totalCents: 3190275, incomplete: false, olderClose: false, runs: [TQQQ_VR] };
export const ibGroup: DashboardGroupDto = { strategy: IB, totalCents: 0, incomplete: false, olderClose: false, runs: [] };
export const ibFull: DashboardGroupDto = { ...ibGroup, totalCents: 205900, runs: [NVDA_IB] };
export const DASH: DashboardDto = { today: '2026-11-26', closeDate: '2026-11-25', closesBehind: false, groups: [mrGroup, vrGroup, ibGroup] };
export const BEHIND = "These closes are behind: the last session's close has not been stored yet.";
export const HINT = "Closes are stored after each trading day at 17:00 New York time (tried again at 18:00 and 19:00), and checked again by the next trading morning's jobs (04:30 and 07:30).";

export const dashReads = { n: 0 };
export const dash = {
  url: '/api/dashboard',
  status: 200,
  get json(): unknown {
    dashReads.n += 1;
    return this.body;
  },
  body: DASH as unknown,
};
