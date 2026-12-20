# Platforms: The Meritz client
Scope: how the Meritz client in `@st/brokers` gets and keeps an access token, builds a request, paces itself, turns a failure into a `BrokerError`, follows paged answers and keeps secrets out of every message and log line. The reads built on it (cash, holdings, orders) are not here.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md) (the types, `BrokerError` and `maskSecrets` this client uses).
Main code: `packages/brokers/src/meritz/token.ts`, `packages/brokers/src/meritz/client.ts`, `packages/brokers/src/meritz/http.ts`

The client is built from one account's secrets, the injected `PlatformDeps` and a base URL (`MERITZ_BASE_URL` by default). It reads time only through `deps.now()`, waits only through `deps.sleep()`, calls only `deps.fetch` (never `globalThis.fetch`) and never calls Meritz's token revoke. Nothing in it places, cancels or reserves an order.

## The token is reused until a day is left
`token()` returns the token held in memory, then the one in the account's token store, while more than 24 hours (`TOKEN_RENEW_BEFORE_MS`) of its life is left. Otherwise it sends `POST <base>/oauth2/token` with the headers `content-type: application/x-www-form-urlencoded` and `mac_address`, and the body `grant_type=client_credentials&client_id=<appKey>&client_secret=<appSecret>&scope=login`, each value through `encodeURIComponent`. The expiry is `now() + expires_in * 1000` (`expires_in` is a number or a numeric string); the token goes to `tokenStore.put`. Calls that arrive while a request is running share it, so one burst makes one request. `renew()` forgets the token in memory and in the store and issues a new one, also shared. The log lines are `token reused` and `token issued`; the token is never logged. A non-2xx answer, an answer without `access_token` or with an `expires_in` that is not a positive number is `login`, with the answer's `rsp_cd`, `http-<status>` or `bad-token-answer` as the code; a thrown fetch is `unreachable`.
- Code: `packages/brokers/src/meritz/token.ts` (`makeTokenKeeper`, `TokenKeeper`, `TOKEN_RENEW_BEFORE_MS`)
- Tests: `packages/brokers/test/meritz-token.test.ts`

## A request is a GET with two headers and a time limit
`get(path, query)` sends `GET <base><path>?<query>` with `authorization: Bearer <token>` and `mac_address`. The query is built with `encodeURIComponent` on each key and value (a space is `%20`, never `+`). Each request, the token request too, carries `AbortSignal.timeout(MERITZ_TIMEOUT_MS)`. A 2xx JSON answer is a success whatever its `rsp_cd`, because Meritz sometimes puts NUL bytes in a good answer's `rsp_cd`; the returned body has the NULs stripped and the code trimmed.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`, `MeritzClient`, `MeritzBody`), `packages/brokers/src/meritz/http.ts` (`request`, `queryString`, `clean`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## Requests keep a pace of 120 ms
Before each request, the token request included, the client sleeps what is left of `MERITZ_PACE_MS` since the previous one, when that is positive; the first request of a client never waits. The slot is taken before the sleep, so two callers cannot send inside one pace.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## A failure is a BrokerError
A thrown fetch is `unreachable`, code `timeout` for a `TimeoutError` and `network` otherwise. A body that is not a JSON object is `unreachable` with `http-<status>`. A non-2xx JSON answer is `refused`, with its `rsp_cd` (NULs stripped, trimmed) as the code, or `http-<status>` when it has none. The one exception is `EGW00121` (the token is not valid): the client renews the token and retries the read once; a second `EGW00121` is `login` with that code, after exactly two token requests and two reads.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`), `packages/brokers/src/meritz/http.ts` (`request`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## Pages are followed by their exact key
`pages(path, query)` calls `get` and stops on `rsp_cd` `5766`, `5820` or `5822`. There is more when `rsp_cd` is `5762` or `tr_cont` is `1`; the next request adds `tr_cont=1&tr_cont_key=<the key>` to the query, with the key exactly as sent, trailing spaces kept (a changed key makes Meritz send the first page again without an error). A signal of more without a key (missing or only spaces) ends the read and logs `paging stopped: more signalled without a key`. The 51st page is `parse` `paging-cap` and a key seen before is `parse` `paging-repeat`. Each page logs `GET <path> page <n> rsp_cd <code>` and ` rows <count>` when `data` is an array.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`)
- Tests: `packages/brokers/test/meritz-paging.test.ts`

## Secrets never leave unmasked
Every error message and every log line goes through `maskSecrets` with the app key, the app secret, the token held now and the account number; a message is cut to 300 characters after the masking. `client.log` is `deps.log` behind that masking, and later reads log through it. The answer's `rsp_msg` and `rsp_sub_msg` are part of a message, so they are masked too.
- Code: `packages/brokers/src/meritz/http.ts` (`makeMasker`, `maskedMessage`, `describeBody`), `packages/brokers/src/meritz/client.ts` (`MeritzClient`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## The tests use recorded answers
The tests call the client through an injected fetch that answers from recorded bodies (`packages/brokers/test/fixtures/meritz/`), with a fake clock whose `sleep` moves it; none reaches Meritz. `meritzFetch` takes the first unused route that matches a path, then repeats the last match; a request with no route throws. `fakeDeps` gives the clock (`T0`), the recorded sleeps and log lines and an in-memory token store.
- Code: `packages/brokers/test/meritz-fetch.ts` (`meritzFetch`, `fakeDeps`, `T0`, `ACCOUNT`, `fixture`)
- Tests: `packages/brokers/test/meritz-client.test.ts`, `packages/brokers/test/meritz-token.test.ts`, `packages/brokers/test/meritz-paging.test.ts`
