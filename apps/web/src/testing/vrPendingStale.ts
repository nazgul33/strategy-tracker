// The routes of the Pending tab's tests: the view of the run's waiting rows, the press, a reject and a saved edit.
import { VR_PENDING } from './vr';
import { vrViewOf } from './vrPending';

export const NOT_PENDING = 'This fill is no longer waiting: it was already confirmed or rejected.';
export const SERVER_ERROR = 'The server had a problem (boom). Try again; if it keeps failing, check the server log.';
export const OFFLINE = 'Could not reach the server. Check the connection and try again.';

export const press = { method: 'POST' as const, url: '/pending/confirm-checked', status: 200, json: { days: [], ask: null } as unknown };
export const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
export const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };
/** The view GET; `gets` counts its reads. The Rejected and Set aside reads have their own URLs under it, so a test that opens them puts their routes first. */
export const view = { url: '/pending/view', status: 200, gets: 0, body: vrViewOf(VR_PENDING) as unknown, get json(): unknown { this.gets += 1; return this.body; } };

export const vrTabRoutes = [press, reject, put, view];

export function resetVrTabRoutes(): void {
  press.status = 200;
  press.json = { days: [], ask: null };
  reject.status = 204;
  reject.json = undefined;
  put.status = 204;
  put.json = undefined;
  view.status = 200;
  view.gets = 0;
  view.body = vrViewOf(VR_PENDING);
}
