# Platforms: The Meritz client
Scope: how the Meritz client in `@st/brokers` gets and keeps an access token, builds a request, paces itself, turns a failure into a `BrokerError`, follows paged answers and keeps secrets out of every message and log line; and the reads built on it (cash, holdings, today's orders, the order history, executions, reservations), Meritz's times, the folding of modify and cancel rows, the code maps, ticker resolution, the account check and `meritzPlatform`.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md) (the types, `BrokerError` and `maskSecrets` this client uses), [meritz-notices.md](meritz-notices.md) (the live notice stream and the account-number match).
Main code: `packages/brokers/src/meritz/token.ts`, `packages/brokers/src/meritz/client.ts`, `packages/brokers/src/meritz/http.ts`, `packages/brokers/src/meritz/codes.ts`, `packages/brokers/src/meritz/reads.ts`, `packages/brokers/src/meritz/history.ts`, `packages/brokers/src/meritz/amend.ts`, `packages/brokers/src/meritz/times.ts`, `packages/brokers/src/meritz/prices.ts`, `packages/brokers/src/meritz/session.ts`

The client is built from one account's secrets, the injected `PlatformDeps` and a base URL (`MERITZ_BASE_URL` by default). It reads time only through `deps.now()`, waits only through `deps.sleep()`, calls only `deps.fetch` (never `globalThis.fetch`) and never calls Meritz's token revoke. Nothing in it places, cancels or reserves an order: the token request is its only POST.

## A token is used until it ends
Meritz's token lives 12 hours (`expires_in` 43200, a number), and on the account (2026-12-29):
- `expires_date` is Korea time, and the token ends at that second: reads are then refused with `EGW00121`.
- Until the end, every token request returns the same token with the same `expires_date`, in the last hour too; no new token is issued early.
- For a short while after the end, a token request still returns the dead token, with `expires_in` 43200 and the past `expires_date` (seen 35 seconds after; a new token came 2 minutes 44 seconds after).

So there is no renewal margin: `token()` returns the token held in memory, then the one in the account's token store, while its end is after `now()`. Otherwise it sends `POST <base>/oauth2/token` with the headers `content-type: application/x-www-form-urlencoded` and `mac_address`, and the body `grant_type=client_credentials&client_id=<appKey>&client_secret=<appSecret>&scope=login`, each value through `encodeURIComponent`. `expires_in` (a number or a numeric string) is the nominal 12 hours even for a token that already lives. So the expiry is the earlier of `expires_date` (read [as Korea time](#meritz-times-are-read-as-the-korean-clock)) and `now() + expires_in * 1000`; an `expires_date` that is absent or not a time is ignored. A token whose `expires_date` is at or before `now()` is not taken: it is neither stored nor returned, the request throws `unreachable` with code `token-not-ready`, and the next call asks again. Any other token goes to `tokenStore.put`. Calls that arrive while a request is running share it, so one burst makes one request. `renew()` forgets the token in memory and in the store and issues a new one, also shared. The log lines are `token reused` and `token issued`; the token is never logged. A thrown fetch is `unreachable`. A non-2xx answer, or one without `access_token` or with an `expires_in` that is not a positive number, gave no token; `login` tells the owner to change his keys, so it is kept for an answer that speaks of them. The first rule that fits decides: a body that is not a JSON object is `unreachable`; the codes `EGW00103` and `EGW00116` are `login` with any status; 408 and 429 are `unreachable`; 400, 401 and 403 without `rsp_cd` are `login`; a 5xx without `rsp_cd` is `unreachable`; a 2xx without `rsp_cd` is `parse`, code `bad-token-answer`; anything else is `refused`, a 403 with a code we do not know too, as it may be a passing limit. The code of all but `parse` is the `rsp_cd`, else `http-<status>`.
- Code: `packages/brokers/src/meritz/token.ts` (`makeTokenKeeper`, `TokenKeeper`)
- Tests: `packages/brokers/test/meritz-token.test.ts`, `packages/brokers/test/meritz-client.test.ts`

## A request is a GET with two headers and a time limit
`get(path, query)` sends `GET <base><path>?<query>` with `authorization: Bearer <token>` and `mac_address`. The query is built with `encodeURIComponent` on each key and value (a space is `%20`, never `+`). Each request, the token request too, carries `AbortSignal.timeout(MERITZ_TIMEOUT_MS)`. A 2xx JSON answer whose `data` is an array is a success whatever its `rsp_cd`, because Meritz sometimes puts NUL bytes in a good answer's `rsp_cd`; in the returned body `rsp_cd` has the NULs stripped and is trimmed. A 2xx answer whose `data` is not an array is refused with its stripped code unless that code is in `MERITZ_OK_CODES` (empty, `0000`, `5762`, `5766`, `5820`, `5822`), so a gateway error sent with status 200 (`IGW50004`) is not read as an empty success.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`, `MeritzClient`, `MeritzBody`, `MERITZ_OK_CODES`), `packages/brokers/src/meritz/http.ts` (`request`, `queryString`, `clean`)
- Tests: `packages/brokers/test/meritz-client.test.ts`, `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-no-post.test.ts`

## Requests keep a pace of 120 ms
Before each request, the token request included, the client sleeps what is left of `MERITZ_PACE_MS` since the previous one, when that is positive; the first request of a client never waits. The slot is taken before the sleep, so two callers cannot send inside one pace.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## A failure is a BrokerError
A thrown fetch is `unreachable`, code `timeout` for a `TimeoutError` and `network` otherwise. A read's body that is not a JSON object is `unreachable` with `http-<status>`. A non-2xx JSON answer is `refused`, with its `rsp_cd` as the code (NULs stripped, trimmed, a number read as its digits, cut at 32 characters; a token request's code is read the same way, and its kind is decided [above](#a-token-is-used-until-it-ends)), or `http-<status>` when it has none. The one exception is `EGW00121` (the token is not valid): the client renews the token and retries the read once. When the renewal gives back the refused token (a local clock behind Meritz's, so the dead token still looks alive), or a token that has already ended, the read is not sent again and the failure is `unreachable` with code `token-not-ready`: nothing is wrong with the credentials, the new token is not ready yet. A second `EGW00121`, on a token that differs from the first, is `login` with that code, after two reads and one renewal (two token requests when no usable token was held or stored before).
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`), `packages/brokers/src/meritz/http.ts` (`request`, `clean`, `codeOf`)
- Tests: `packages/brokers/test/meritz-client.test.ts`, `packages/brokers/test/meritz-token.test.ts`

## Pages are followed by their exact key
`pages(path, query)` calls `get` and stops on `rsp_cd` `5766`, `5820` or `5822`. There is more when `rsp_cd` is `5762` (as text or as a number) or `tr_cont` is `1`; the next request adds `tr_cont=1&tr_cont_key=<the key>` to the query, with the key exactly as sent, trailing spaces kept (a changed key makes Meritz send the first page again without an error). A signal of more without a key (missing or only spaces) ends the read and logs `paging stopped: more signalled without a key`. The 51st page is `parse` `paging-cap` and a key seen before is `parse` `paging-repeat`. Each page logs `GET <path> page <n> rsp_cd <code>` and ` rows <count>` when `data` is an array.
- Code: `packages/brokers/src/meritz/client.ts` (`makeMeritzClient`)
- Tests: `packages/brokers/test/meritz-paging.test.ts`

## Secrets never leave unmasked
Every error message and every log line is masked: the app key, the app secret and the token held now go through `maskSecrets`, and the account number is replaced whole by `****` and its last 4 digits (the form Settings shows; `****` alone when it has 4 characters or fewer), so no text holds more of it. A message is cut to 300 characters after the masking. `client.log` is `deps.log` behind that masking, and later reads log through it. The answer's `rsp_msg` and `rsp_sub_msg` are part of a message, so they are masked too.
- Code: `packages/brokers/src/meritz/http.ts` (`makeMasker`, `maskedMessage`, `describeBody`), `packages/brokers/src/meritz/client.ts` (`MeritzClient`)
- Tests: `packages/brokers/test/meritz-client.test.ts`

## The code maps turn Meritz's codes into the app's words
`orderTypeOf` reads `aspr_type_code` (1 market, 2 limit, 4 LOO, 5 LOC, 6 MOO, 7 MOC) and `reservationTypeOf` reads `rsev_aspr_tpcd` (1 limit, 2 market, the rest as for orders); any other code is `other`. `sideOf` reads `seln_byov_clcd` (1 sell, 2 buy; else `parse` `bad-side`). `orderKindOf` reads `oder_rctf_cncl_cls_code` (0 new, 1 modify, 2 cancel; else `parse` `bad-kind`). `reservationKindOf` reads `oder_rsev_cls_code` (1 normal, 2 period-remaining, 3 period, 4 day) and `submitAtOf` reads `oder_rsev_hour_clcd` (0 open, 1 close-10, 2 close-30, 3 open+30); others are `other`. `orderStatusOf` takes the first rule that holds: stat 1, 2 or 4 is `refused`; stat 3 is `cancelled` (even with fills); confirmed cancelled shares above 0 are `cancelled`; filled equal to ordered, with ordered above 0, is `filled`; filled above 0 is `partly`; otherwise `open` (so a 0/0 row is open). `isoOf` turns `YYYYMMDD` into an `ISODate` (`parse` `bad-date` unless it is a real date) and `compactOf` goes back.
- Code: `packages/brokers/src/meritz/codes.ts` (`orderTypeOf`, `reservationTypeOf`, `sideOf`, `orderKindOf`, `reservationKindOf`, `submitAtOf`, `orderStatusOf`, `isoOf`, `compactOf`)
- Tests: `packages/brokers/test/meritz-codes.test.ts`

## Cash and holdings
`readCash` sends `GET /trading/v1/overseas/orders/estimate` with `intg_marg_iqry_yn=N` and takes `oder_crnc_oder_able_camt` of the row whose `crcd` is `USD`, in myriadths; with no USD row it answers `0n` and logs `cash: no USD row`. That figure already holds back open buy orders (price times shares plus an estimated fee). `readHoldings` pages `GET /accounts/v1/me/overseas/holdings` and groups the rows by ticker (`ovrs_stck_symb_iscd`) and `rmnd_clcd` (1 normal, 2 fractional, 3 loan; a row with another code is skipped and logged). `shares` and `sellable` are the sums of the whole parts of `rmnd_dqty` and `seln_able_dqty`, `fraction` is true when any quantity had a remainder, and `orderExchange` is `ovrs_exch_vndr_idno`. So a fractional row of 0.25 share is its own holding with `shares: 0` and `fraction: true`, and a loan row stays apart from the normal one.
- Code: `packages/brokers/src/meritz/reads.ts` (`readCash`, `readHoldings`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`

## Today's orders and executions
`readTodayOrders` pages `GET /trading/v1/overseas/orders/today` with `cntg_cls_code=0` (every state; 1 filled, 2 not filled) and `seln_byov_clcd=0` (both sides; 1 sell, 2 buy). The portal calls both optional, but without `cntg_cls_code` Meritz answers `5820` (nothing). `oder_date` is Meritz's order day, which can be the day before the Korea date of `oder_exec_ymdh` (an order placed at 07:47 Korea time carries the date before). `ref` is `oder_no` as text and `isoOf(oder_date)`; `originalOrderNo` is null when `orgl_oder_no` is 0, empty or absent. `price` is null for market, MOO and MOC, otherwise `ovrs_stck_oder_prc`; `avgFillPrice` is `cntg_crnc_prc` when `cntg_qty` is above 0, else null; `filledAmount` is `cntg_camt`; `fee` is `oder_cfee` plus `acpl_oder_cexpn` (the commission plus the local costs, myriadths) with both in `feeParts`, and `fee` is null (and `feeParts` null) when the row has neither field, never `0n`; `refusal` is `ovrs_stck_rfus_reas` or null; `placedAt` is `oder_exec_ymdh` as given and `placedAtMs` its instant ([times](#meritz-times-are-read-as-the-korean-clock)). The shares are the whole parts of `odqt`, `cntg_qty` and `cncl_cnfr_qty`, with `fraction` true when any had a remainder; the status reads them with their fractions, so 10.55 ordered and 10 filled is `partly`. `readExecutions` pages `GET /trading/v1/overseas/orders/detail` with `oder_sta_date` (compact) and `oder_no`, keeps the rows whose `cntg_no` is above 0 and maps `cntg_no`, `cntg_dqty`, `cntg_crnc_prc`, `cntg_camt` and `cntg_ymdh` (as given, with `filledAtMs` its instant); each execution is for one fill, not a running total. `readTodayOrders` returns its rows through `foldAmendments(rows, 'today')`.
- Code: `packages/brokers/src/meritz/reads.ts` (`readTodayOrders`, `readExecutions`, `rowsOf`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`

## The rows of a read
`rowsOf` joins the `data` rows of the pages: an absent `data` (a `5820` or `5822` answer has none) or a null one is no rows, and a `data` that is present and not an array is `parse` `bad-data`, so a changed shape is an error and not an empty account.
- Code: `packages/brokers/src/meritz/reads.ts` (`rowsOf`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`

## The order history read
`readOrderHistory(from, to)` (the session's `ordersBetween`, Meritz order dates, both ends included) pages `GET /trading/v1/overseas/orders/history` (TR `obtro_oder_201r`, 10 requests a second) with `oder_sta_date` and `oder_fin_date` (`YYYYMMDD`; a start after the end is `3174`), `cntg_cls_code=0` and `seln_byov_clcd=0` (every side; an unlisted value silently gives `5820`). Later pages send `tr_cont=1` and `tr_cont_key` back byte for byte in the query string. `5762` is more, `5766` done and `5820` nothing; an error is HTTP 500 with `rsp_cd` and `rsp_msg` and no `data`. A row is read from `oder_date`, `oder_no`, `orgl_oder_no` (0 for a new order, else the order just before), `iscd`, `seln_byov_clcd`, `oder_dqty`, `cntg_dqty`, `ovrs_stck_oder_prc`, `ovrs_stck_oder_stat_cls_code`, `oder_rctf_cncl_cls_code`, `oder_exec_ymdh`, `aspr_type_code` (today's codes), `ovrs_stck_rfus_reas` and `entm_onsl_intg_clcd`. `ncnt_odqt` is unreliable, and `cntg_no`, `oder_amt` and `oder_unpr` are always 0; the row has no fee and no confirmed cancel quantity.
- The ticker is `iscd` before its last dot and the order exchange comes from the suffix through `US_EXCHANGES` (`OQ` 0537, `NY` 0321, `AX` 0066); any other suffix gives `''` and the row is kept.
- Shares are `oder_dqty` and filled shares `cntg_dqty` (whole parts; `fraction` is true for a remainder or for `entm_onsl_intg_clcd` `30`); `cancelledShares` is 0, `avgFillPrice` null, `filledAmount` 0 and `fee` and `feeParts` null.
- The status is `refused` for stat 1, 2 or 4, `cancelled` for 3, otherwise by the filled shares against the shares (`filled` only above 0 shares).
- The rows go through `foldAmendments(rows, 'history')`.
- Code: `packages/brokers/src/meritz/history.ts` (`readOrderHistory`), `packages/brokers/src/meritz/prices.ts` (`US_EXCHANGES`), `packages/brokers/src/meritz/session.ts` (`openMeritz`)
- Tests: `packages/brokers/test/meritz-history.test.ts`
- Spec: `docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md`

## Modify and cancel rows are folded
Meritz lists a modify or a cancel as a row of its own, and a modify takes a new order number. `foldAmendments(rows, source)` makes a confirmed cancel row mark its target `cancelled` (followed back through its modify chain, so a cancel of a modified order reaches the first order too), keeps the target's filled shares and drops the cancel row. A confirmed modify row ends its target as `cancelled` and stays as an order of its own (`kind` `modify`, `originalOrderNo` the target). A modify row that is refused or cancelled changes nothing, and a target that is filled stays filled. Today's read confirms a cancel by its confirmed shares above 0, which become the target's `cancelledShares`. The history has no such quantity, so a cancel row that is neither refused nor cancelled counts as confirmed and cancels the target's shares not yet filled. A cancel row that is not confirmed stays in the list, and a confirmed one with no target in the rows is dropped. A target is the order of the named number on the amending row's own order date, else on the nearest earlier date, because a US session spans two Korean dates and an amendment placed after Korea midnight may name an order of the date before; a later date is never searched. A target is looked up by order date and number. The rows given are not changed.
- Code: `packages/brokers/src/meritz/amend.ts` (`foldAmendments`)
- Tests: `packages/brokers/test/meritz-amend.test.ts`

## Meritz times are read as the Korean clock
`oder_exec_ymdh`, `cntg_ymdh` and the token's `expires_date` (`YYYY-MM-DD HH:MM:SS`) and a date with a time (`YYYYMMDD` with `HHMMSS` or `HHMMSSmmm`) are read as `Asia/Seoul` (`MERITZ_TIME_ZONE`), which has kept +09:00 all year since 1988; `meritzInstant` and `meritzDateTime` return epoch ms, or null for text that is not a time (empty, `000`, an impossible date or hour). The zone of `oder_exec_ymdh` and `expires_date` is confirmed on the account; a test checks the offset with `Intl` for the sample dates.
- Code: `packages/brokers/src/meritz/times.ts` (`MERITZ_TIME_ZONE`, `meritzInstant`, `meritzDateTime`)
- Tests: `packages/brokers/test/meritz-times.test.ts`

## Reservations
`readReservations(from, to)` pages `GET /trading/v1/overseas/reserved-orders` with `iqry_sta_date` and `iqry_fin_date` (compact), `seln_byov_clcd=0` (both sides), `iqry_cls_code=1` (by order day), `iqry_idnt_clcd=0` (cancelled ones too) and `oder_rsev_cls_code=0` (every kind). `ref` is `rsev_acpt_srno` and `isoOf(rsev_acpt_date)`; `price` is null for the market types; `shares` is `odqt`, `filledShares` is `acml_cntg_qty`; `firstDay` and `lastDay` are `oder_sta_date` and `oder_fin_date`; `cancelled` is `rsev_cncl_yn` `Y` and `cancellable` is `cncl_able_yn` `Y`.
- Code: `packages/brokers/src/meritz/reads.ts` (`readReservations`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`

## A ticker is resolved across the US exchanges
`probePrice` sends `GET /market/v1/overseas/prices` (`mrkt_div_code=OV`, `mrkt_cls_code`, `iscd`, `dely_rltm_cls_code` 1 for delayed and 0 for real-time) and is true when `data.iscd` is a non-empty text; an empty `iscd` or a `refused` answer is false, and any other failure is thrown. `resolveSymbol` upper-cases and trims the ticker and probes `OQ`, `NY` and `AX` (`US_EXCHANGES`, with the order-side codes 0537, 0321 and 0066), always delayed, and answers the first hit as `{ ticker, orderExchange, priceExchange }`, or null; an empty ticker is null with no request.
- Code: `packages/brokers/src/meritz/prices.ts` (`US_EXCHANGES`, `probePrice`, `resolveSymbol`)
- Tests: `packages/brokers/test/meritz-check.test.ts`

## The check reads cash, holdings and the live prices
`check()` (the session's, from `openMeritz`) runs `readCash`, `readHoldings` and `livePricesKind` in that order; the first read fetches the token, so a refused login surfaces before any read is sent. `livePricesKind` probes AAPL on `OQ` with real-time quotes (`realtime`), then delayed ones (`delayed`), else `unknown`. The answer is `ok` with `accountNumber` `unchecked` until the session's live stream has seen a notice, then `match` or `mismatch` ([the account-number match](meritz-notices.md#the-account-number-match-comes-from-the-first-notice)), the orderable USD, the count of distinct tickers held with shares or a fraction, and the prices kind. A `BrokerError` becomes `ok: false` with its kind as the reason (`login`, `unreachable`, `refused`; `parse` is `unexpected`), its code and its message masked and cut to 300 characters; any other throw is `unexpected` with code `error`. `openMeritz` builds one client for each session; `meritzPlatform` (`MERITZ_INFO` and `openMeritz`) is in the default registry.
- Code: `packages/brokers/src/meritz/session.ts` (`openMeritz`, `meritzPlatform`), `packages/brokers/src/meritz/prices.ts` (`livePricesKind`)
- Tests: `packages/brokers/test/meritz-check.test.ts`

## The check script
`scripts/broker-check.ts "<nickname>" [--ticker T]` is run only by the owner against his own account, never in tests. It needs `DATABASE_URL` and a valid `BROKER_SECRET_KEY` (otherwise it prints the reason and exits 2; so does an unknown nickname), runs no migration, opens the account's session through `makeBrokerSessions` with the global `fetch`, `Date.now` and `Bun.sleep` and a log to stderr, reuses the stored token (a renewed one is written back through the token store), and prints `reportJson` to stdout; the exit code is 0, or 1 when the check failed. `runBrokerCheck` calls `check()` and stops there when it fails; otherwise it reads `holdings()`, `todayOrders()`, `reservations(today - 7 days, today + 30 days)`, `resolve(ticker)` (default `AAPL`) and `executions(ref)` for each order with `filledShares > 0`. For each today's order with a fee it logs one line, `order <no> fee commission <usd> local <usd> total <usd>` (`feeLine`); the report JSON carries `fee` and `feeParts` as text. For each today's order it also logs `order <no> placed <time columns>`, and for each execution `order <no> execution <execNo> <time columns>`; the columns (`timeColumns`) are the raw text, the parsed UTC instant, the New York time and the Korea time, as `2026-12-18 23:40:05 = 2026-12-18T14:40:05Z = 2026-12-18 09:40:05 NY = 2026-12-18 23:40:05 KST`, or `<raw> (not a time)` when the text does not parse, so the owner can confirm the zone of Meritz's times. It places, cancels and reserves nothing and never revokes the token. The module reads no environment at import.
- Code: `scripts/broker-check.ts` (`parseCheckArgs`, `runBrokerCheck`, `reportJson`, `feeLine`, `timeColumns`, `CheckReport`)
- Tests: `scripts/broker-check.test.ts`

## To confirm with the check script
- `mac_address`: what it must hold.
- Whether `intg_marg_iqry_yn=Y` counts KRW in the orderable USD on an account with integrated margin.
- Whether `ovs_orders_today` pages.
- How a reservation's daily order shows in `todayOrders` (the owner places one reservation by hand; the script lists both).
- Which `iqry_cls_code` lists the reservations the owner expects.
- The zone of `cntg_ymdh`, not yet seen with a fill.
- When `oder_date` moves to the next day.
- Whether the history's cancel row in state 0 always means a confirmed cancel.
- Whether a cancel's or modify's `orgl_oder_no` keeps its target's order date (`oder_date`), or Meritz dates it with the amendment (the fold falls back to the nearest earlier date).
- Meritz's US order window at 04:30 and 07:30 New York, and its close-order cutoff (read from the app, not the script).

## Known limits
- The account number is `unchecked` until the live stream has seen a notice: no read returns it ([the notice stream](meritz-notices.md)).
- No 03:30 token renewal yet: the token is renewed when a read or a connect of the notice stream finds it ended, when a read finds it revoked, or on the stream connect after `EGW00121` ([followups](../../superpowers/followups/2026-12-20-trading-platforms-pr1-followups.md)).
- A refused exchange probe is always a miss, so a rate limit or a passing gateway code can make `resolve` answer null, or the live price kind `delayed` or `unknown`, for a real ticker ([followups](../../superpowers/followups/2026-12-20-trading-platforms-pr1-followups.md)).
- The history has no fee, no execution number and no average fill price; only today's read gives a fee, and the history's cancel confirmation is a rule, not a quantity.

## The tests use recorded answers
The tests call the client through an injected fetch that answers from recorded bodies (`packages/brokers/test/fixtures/meritz/`), with a fake clock whose `sleep` moves it; none reaches Meritz. `meritzFetch` takes the first unused route that matches a path, then repeats the last match; a request with no route throws. `fakeDeps` gives the clock (`T0`), the recorded sleeps and log lines and an in-memory token store.
- Code: `packages/brokers/test/meritz-fetch.ts` (`meritzFetch`, `fakeDeps`, `T0`, `ACCOUNT`, `fixture`)
- Tests: `packages/brokers/test/meritz-client.test.ts`, `packages/brokers/test/meritz-token.test.ts`, `packages/brokers/test/meritz-paging.test.ts`, `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-check.test.ts`
