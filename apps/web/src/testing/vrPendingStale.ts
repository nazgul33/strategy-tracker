import { VR_PENDING } from './vr';

export const NOT_PENDING = 'This fill is no longer waiting: it was already confirmed or rejected.';
export const SERVER_ERROR = 'The server had a problem (boom). Try again; if it keeps failing, check the server log.';
export const OFFLINE = 'Could not reach the server. Check the connection and try again.';

export const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: {} as unknown };
/** The preview GET of Confirm all: it must come before the `list` route, whose URL it contains. */
export const previewAll = { url: '/pending/confirm-all', status: 200, json: { book: [VR_PENDING[0]!, VR_PENDING[1]!], replace: [], skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 } as unknown };
export const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50 } as unknown };
export const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
export const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };
export const list = { url: '/pending', status: 200, json: VR_PENDING as unknown };
