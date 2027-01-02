import { expireSession, getToken } from './api.session';

export type Http = (url: string, init?: RequestInit) => Promise<Response>;

/** Server error codes (Hono routes + domain errors) plus the `http-${status}`
 * fallback for responses without a JSON `{error}` body. */
export type ApiErrorCode =
  | 'unauthorized'
  | 'not-found'
  | 'no-run'
  | 'not-pending'
  | 'ticker-mismatch'
  | 'order-not-found'
  | 'order-not-open'
  | 'invalid-reason'
  | 'invalid-body'
  | 'not-last'
  | 'no-bucket-for-sell'
  | 'no-empty-bucket'
  | 'no-fill'
  | 'invalid-fill'
  | 'immutable-field'
  | 'bucket-changed'
  | 'bucket-not-empty'
  | 'bucket-not-found'
  | 'bucket-not-held'
  | 'invalid-bucket'
  | 'mixed-buckets'
  | 'same-bucket'
  | 'move-planned-since'
  | 'run-closed'
  | 'pool-changed'
  | 'choose-bucket'
  | 'fill-date-in-future'
  | 'invalid-fill-date'
  | 'name-taken'
  | 'invalid-shares'
  | 'too-many-shares'
  | 'correction-not-found'
  | 'correction-not-open'
  | 'correction-stale'
  | 'sim-finalized'
  | 'pipeline-error'
  | 'unsupported-image'
  | 'image-too-large'
  | 'capture-failed'
  | 'vision-not-configured'
  // test-sample routes (/api/vision-reviews/:id/sample, /mask)
  | 'sample-marked'
  | 'rows-waiting'
  | 'invalid-reads'
  | 'invalid-rects'
  | 'undecodable'
  // VR routes (/api/vr)
  | 'vr-name-taken'
  | 'vr-negative-shares'
  | 'vr-too-large'
  | 'vr-open-required'
  | 'vr-not-pending'
  | 'invalid-side'
  | 'invalid-price'
  | 'invalid-fee'
  | 'invalid-date'
  | 'invalid-kind'
  | 'invalid-amount'
  | 'invalid-note'
  | 'cash-date-in-future'
  // split hold routes of the MR and VR runs (`/api/runs/:id/split`), and the writes a split answer blocks
  | 'split-held'
  | 'split-answered'
  | 'split-fills-after'
  | 'split-stale'
  | 'split-answer-used'
  | 'split-not-held'
  | 'split-ratio-needed'
  | 'invalid-split-answer'
  // a Resume or "no split" of a run of any strategy whose split is not answered, or is counted already
  | 'split-unanswered'
  | 'split-counted'
  // IB routes (/api/ib)
  | 'ib-name-taken'
  | 'ib-log-not-checkable'
  | 'ib-nothing-to-send'
  | 'ib-before-start'
  | 'ib-cycle-closed'
  | 'ib-fill-after-cycle-end'
  | 'ib-also-end-elsewhere'
  | 'ib-rebook-ends-next-cycle'
  | 'ib-negative-shares'
  | 'ib-negative-shares-uncounted'
  | 'ib-negative-cash'
  | 'ib-cash-after-buy'
  | 'ib-manual-not-split'
  | 'ib-too-large'
  | 'ib-no-split-hold'
  | 'ib-none-not-hold'
  | 'ib-no-recorded-split'
  | 'ib-split-answered'
  | 'ib-split-mismatch'
  | 'ib-correction-not-removable'
  | 'ib-split-recorded'
  | 'ib-split-in-use'
  | 'ib-split-not-removable'
  | 'ib-split-not-trading-day'
  | 'ib-split-before-fills'
  | 'ib-split-breaks-run'
  | 'ib-split-near-recorded'
  | 'ib-split-ends-other-run'
  | 'ib-split-answer-first'
  | 'ib-split-merge-conflict'
  | 'ib-split-no-pair'
  | 'ib-split-answer-exists'
  | 'ib-try-again'
  | 'ib-day-not-assumed'
  | 'ib-settle-first'
  | 'ib-settle-flagged-first'
  | 'ib-settle-with-later'
  | 'ib-settle-not-latest'
  | 'ib-settle-has-later'
  | 'ib-undo-ends-cycle'
  | 'ib-cycle-ends'
  | 'ib-cycle-end-blocked'
  | 'ib-early-sale-lost'
  | 'ib-end-morning-closed'
  | 'ib-not-pending'
  | 'ib-run-closed'
  | 'ib-run-closed-after'
  | 'ib-run-no-funds'
  | 'correction-date-in-future'
  | 'invalid-ratio'
  | 'invalid-order-kind'
  | 'invalid barTickers'
  | 'not-held'
  | 'explained'
  | 'not-open'
  // price-bar and simulator routes
  | 'invalid-ticker'
  | 'ticker-held'
  | 'unknown-symbol'
  | 'no-candles'
  | 'bars-30m-first'
  | 'try-again'
  | 'off'
  | 'bars-not-ready'
  | 'not-enough-bars'
  // broker account routes (/api/broker/accounts)
  | 'invalid-nickname'
  | 'invalid-platform'
  | 'invalid-account-number'
  | 'invalid-credential'
  | 'nickname-taken'
  | 'credential-taken'
  | 'broker-key-missing'
  | 'account-in-use'
  | 'secrets-unreadable'
  // the Broker choice of a run's create (`brokerAccountId` of /api/mr/runs, /api/vr/runs, /api/ib/runs)
  | 'broker-account-unknown'
  | 'broker-ticker-unknown'
  | 'broker-unreachable'
  | 'broker-off'
  // an account run: a screenshot upload (/api/captures) and a routing ask (/api/runs/:id/broker/asks/:orderId)
  | 'account-run'
  | 'route-stale'
  | `market-data:${string}`
  | `http-${number}`;

export class ApiError extends Error {
  /** `body` is the parsed answer, so a refusal can carry its own figures (`endsOn`, `seq`, `book`, `days`). */
  constructor(readonly status: number, readonly code: ApiErrorCode, readonly body: Record<string, unknown> = {}) {
    super(code);
  }
}

/** The request never got an answer (server down, offline, DNS). The browser's message is kept. */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** The sign-in route: a 401 from it is a wrong password, not an expired session. */
export const LOGIN_URL = '/api/login';

function sentToken(init?: RequestInit): string | null {
  const bearer = new Headers(init?.headers).get('authorization');
  return bearer?.startsWith('Bearer ') ? bearer.slice(7) : null;
}

export async function call<T>(http: Http, url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await http(url, init);
  } catch (e) {
    throw new NetworkError(e instanceof Error ? e.message : String(e), { cause: e });
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (!res.ok) {
    const code = typeof body.error === 'string' ? body.error : `http-${res.status}`;
    const err = new ApiError(res.status, code as ApiErrorCode, body);
    // Every request path goes through here, so a 401 sends the operator to the login page whoever asked. The sign-in request's own
    // 401 is a wrong password, not an expired session, and a 401 for a token that is no longer the current one (the operator signed
    // in again meanwhile) leaves the new session alone.
    if (res.status === 401 && url !== LOGIN_URL && sentToken(init) === getToken()) expireSession();
    throw err;
  }
  return body as T;
}
