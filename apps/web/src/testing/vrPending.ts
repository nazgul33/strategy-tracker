// Shared fetch-stub routes for the VR Pending page tests. Pure data, no runtime imports from the DOM.
import { VR_PENDING, VR_SUMMARY, VR_SUMMARY_FRESH } from './vr';

export const run5 = { ...VR_SUMMARY, pendingCount: 2 };
export const run6 = { ...VR_SUMMARY_FRESH, pendingCount: 0 };

export const list = { url: '/api/vr/runs', status: 200, gets: 0, body: [run5, run6] as unknown, get json(): unknown { this.gets += 1; return this.body; } };
export const pending5 = { url: '/api/vr/runs/5/pending', gets: 0, body: VR_PENDING.slice(0, 2) as unknown, get json(): unknown { this.gets += 1; return this.body; } };
export const pending6 = { url: '/api/vr/runs/6/pending', gets: 0, body: [] as unknown, get json(): unknown { this.gets += 1; return this.body; } };
export const pending7 = { url: '/api/vr/runs/7/pending', gets: 0, body: [VR_PENDING[2]] as unknown, get json(): unknown { this.gets += 1; return this.body; } };
export const confirm = { method: 'POST' as const, url: '/pending/31/confirm', status: 201, json: { fillId: 50 } as unknown };
export const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: {} as unknown };

export const previewAll = { url: '/pending/confirm-all', status: 200, json: { book: [VR_PENDING[0]!, VR_PENDING[1]!], replace: [], skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 } as unknown };

export const vrPendingRoutes = [previewAll, confirm, confirmAll, pending5, pending6, pending7, list];

export function resetVrPendingRoutes(): void {
  list.status = 200;
  list.gets = 0;
  list.body = [run5, run6];
  pending5.gets = 0;
  pending5.body = VR_PENDING.slice(0, 2);
  pending6.gets = 0;
  pending6.body = [];
  pending7.gets = 0;
  pending7.body = [VR_PENDING[2]];
  confirmAll.json = {};
}
