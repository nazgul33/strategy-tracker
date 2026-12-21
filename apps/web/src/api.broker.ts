// Typed client for /api/broker/accounts (apps/server/src/http/routes/broker-accounts.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';
import type { BrokerAccountDto, BrokerAccountInput, BrokerAccountsDto, BrokerCheckDto } from './api.broker.types';

export interface BrokerApi {
  list(): Promise<BrokerAccountsDto>;
  /** A refusal is an `ApiError` with the server's code (`nickname-taken`, `invalid-account-number`, `broker-key-missing`, ...). */
  add(input: BrokerAccountInput): Promise<BrokerAccountDto>;
  edit(id: number, input: BrokerAccountInput): Promise<BrokerAccountDto>;
  /** A 409 `account-in-use` carries `body.runs`, the runs that are not closed. */
  remove(id: number): Promise<void>;
  /** Also answers 200 when the check failed: the failure is in `check`. */
  test(id: number): Promise<{ check: BrokerCheckDto; checkedAt: string }>;
}

const objects = (x: unknown) => Array.isArray(x) && x.every((v) => typeof v === 'object' && v !== null);

/** A 200 that is not the list (an empty or HTML body from a proxy) is a failed request, so the page shows its error note. */
function isAccountsList(body: unknown): body is BrokerAccountsDto {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as { storable?: unknown; platforms?: unknown; accounts?: unknown };
  return typeof b.storable === 'boolean' && objects(b.platforms) && objects(b.accounts);
}

export function createBrokerApi(http: Http, opts: { getToken: () => string | null } = { getToken }): BrokerApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  const json = (method: string, input: BrokerAccountInput): RequestInit => ({
    method,
    headers: headers({ 'content-type': 'application/json' }),
    body: JSON.stringify(input),
  });
  return {
    list: async () => {
      const body = await call<unknown>(http, '/api/broker/accounts', { headers: headers() });
      if (!isAccountsList(body)) throw new ApiError(200, 'http-200');
      return body;
    },
    add: (input) => call<BrokerAccountDto>(http, '/api/broker/accounts', json('POST', input)),
    edit: (id, input) => call<BrokerAccountDto>(http, `/api/broker/accounts/${id}`, json('PATCH', input)),
    remove: async (id) => {
      await call<unknown>(http, `/api/broker/accounts/${id}`, { method: 'DELETE', headers: headers() });
    },
    test: (id) => call<{ check: BrokerCheckDto; checkedAt: string }>(http, `/api/broker/accounts/${id}/test`, { method: 'POST', headers: headers() }),
  };
}

export const brokerApi = createBrokerApi((url, init) => fetch(url, init));
