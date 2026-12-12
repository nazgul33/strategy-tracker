import { VR_PENDING } from './vr';

export const NOT_PENDING = 'This fill is no longer waiting: it was already confirmed or rejected.';
export const SERVER_ERROR = 'The server had a problem (boom). Try again; if it keeps failing, check the server log.';
export const OFFLINE = 'Could not reach the server. Check the connection and try again.';

export const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: {} as unknown };
export const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50 } as unknown };
export const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
export const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };
export const list = { url: '/pending', status: 200, json: VR_PENDING as unknown };
