# Platforms: The Meritz notice stream
Scope: the live order-notice connection of a Meritz session: the subscribe frame, how a frame is read into an `OrderNotice`, the reconnect and its backoff, the session limit, the token the stream asks for, and the account-number match a first notice gives the account check.
Read with: [README.md](README.md), [meritz.md](meritz.md) (the client, the token and the account check), [interface-and-registry.md](interface-and-registry.md#a-live-stream-has-its-own-types) (the stream types and the fake stream).
Main code: `packages/brokers/src/meritz/notices.ts`, `packages/brokers/src/meritz/stream.ts`, `packages/brokers/src/meritz/account-match.ts`, `packages/brokers/src/meritz/session.ts`

## The subscribe frame is one message with the token
There is one address, `MERITZ_WS_URL` (`wss://openapi.imeritz.com:29443/websocket`); the channel is chosen by the message, not the path. The connection carries no credential: `subscribeFrame(token)` is `{"header":{"token":"Bearer <token>","tr_type":"1"},"body":{"tr_cd":"ohhts_cntg_exst"}}`, with no `tr_key` and no account number (the account is the one the token maps to). After the subscribe's ack nothing arrives until an order event happens, so a missed notice is recovered from the REST reads, never from the stream.
- Code: `packages/brokers/src/meritz/notices.ts` (`MERITZ_WS_URL`, `subscribeFrame`)
- Tests: `packages/brokers/test/meritz-notices.test.ts`

## A frame is an ack, an error, a notice or nothing
`parseNoticeFrame` reads one frame (text, bytes, or anything else, which is skipped). Empty, non-JSON and `{}` frames, and frames of another channel, are `skip`; NUL bytes are stripped first. A `header.rsp_cd` or a top-level `rsp_cd` of `00000` is `ack`; any other is `error` with the code (cut to 32 characters) and `rsp_msg` (cut to 300). A frame whose `body.tr_cd` or `header.tr_cd` is `ohhts_cntg_exst` is a `notice`:
- `oder_no` is the order number (required); `orgl_oder_no` is the original order number, `''` and all zeros giving null; `oder_date` (`YYYYMMDD`) is the order date, null when it does not read.
- `rctf_cncl_cls_code` `1`, `2`, `3` is `new`, `modify`, `cancel`; any other value, no order number, or a price or share count that does not read makes the frame an error `bad-notice` (`BAD_NOTICE`).
- `deal_cls_code` `1` is `sell`, `2` is `buy`, anything else null; the ticker is `symb`, else `iscd` before its last dot.
- `aspr_prc` goes through `toMyriadths` (a leading dot reads: `.688` is `6_880n`); an empty or zero price is null. `tlms_aspr_qty` is the shares.
- `cntg_qty` is this event's filled shares (not cumulative) and `cntg_prc` its price, read only when the shares are above 0.
- `svc_id` names the event: `OVSMEM20001` new, `OVSMEM20002` modify (not recorded), `OVSMEM20003` cancel, `OVSMEM20004` done for day; other ids exist: `OVSMEM20007` on the fill sample. `kind` is read from `rctf_cncl_cls_code`, not from it.
- `expired` is true when `svc_id` is `OVSMEM20004` or `endOf` reads `rfus_reas` as `expired` ([Meritz's end texts](meritz-orders.md#the-status-of-an-order)).
- `refused` is true when `aspr_rfus_reas_code` is not empty, or `rfus_reas` is not empty and is not an end text (`endOf` gives null).
- `acno` and `asno` go into `account`; `acnm` (the holder's name) is never read.
A notice has no execution number and no fee; the executions come from the REST read.
- Code: `packages/brokers/src/meritz/notices.ts` (`parseNoticeFrame`, `NoticeFrame`, `BAD_NOTICE`), `packages/brokers/src/meritz/codes.ts` (`endOf`)
- Tests: `packages/brokers/test/meritz-notices.test.ts`

## The stream reconnects until it is closed
`openNoticeStream` connects at once, asks `token()` on every connect (a fresh read of the held token) and sends the subscribe frame on every open. The first `ack` reports `state('up')` and sets the backoff back to the start; a close or an error after it reports `state('down')`. After each drop the stream waits `BACKOFF_MS[i]` (1, 2, 5, 10, 30 and 60 seconds, the last repeated) through the injected `sleep`, then connects again; a token that cannot be had, or a socket that cannot be made, is a drop too. `close()` closes the open socket and stops every reconnect, even one asleep in a backoff, and does not wait for the sleep. An error frame closes the socket and drops it, except `bad-notice`, which is logged and kept. Silence is not watched: the stream sends no ping and has no idle limit.
- Code: `packages/brokers/src/meritz/stream.ts` (`openNoticeStream`, `BACKOFF_MS`, `NoticeStreamDeps`)
- Tests: `packages/brokers/test/meritz-stream.test.ts`, `packages/brokers/test/fake-socket.ts` (`fakeSockets`, `FakeSocket`, `until`)

## A trouble is reported once per run and the session limit waits ten minutes
`trouble({ code, detail })` goes out the first time a code appears and not again until an ack or another code comes, so a loop of the same error is one call. `WSC00110` (the session limit of the app key) also makes the stream wait `SESSION_LIMIT_BACKOFF_MS` (600 000 ms) before the next connect instead of the plain backoff, and leaves the plain backoff where it was. The log lines name the code and counts only (`notice stream: error WSC00110`, `closed 1006`, `next try in 1000 ms`), never a frame, a token, a name or an account number. The session masks the detail it hands on (the app key, the app secret, the held token and the account number) and cuts it to 300 characters.
- Code: `packages/brokers/src/meritz/stream.ts` (`SESSION_LIMIT_BACKOFF_MS`, `openNoticeStream`), `packages/brokers/src/meritz/session.ts` (`openMeritz`)
- Tests: `packages/brokers/test/meritz-stream.test.ts`, `packages/brokers/test/meritz-check.test.ts`

## The session offers a stream only with a WebSocket
`openMeritz` gives the session a `notices(h)` only when `deps.WebSocket` is set; each call opens one stream over the session's client, which supplies the token (`token()` of the keeper) and its masked log. After a `trouble` of `EGW00121` (token not valid) the next connect renews the token instead of reusing it. `session.close()` closes every stream the session opened and may be called again.
- Code: `packages/brokers/src/meritz/session.ts` (`openMeritz`), `packages/brokers/src/meritz/client.ts` (`MeritzClient`, `makeMeritzClient`)
- Tests: `packages/brokers/test/meritz-check.test.ts`

## The account-number match comes from the first notice
No REST read returns the account number; only a notice's `acno` and `asno` do. `accountNumberMatches(stored, acno, asno)` ignores spaces and hyphens and is true when the stored number has 8 digits and equals `acno`, or has 10 digits and equals `acno` plus `asno`; any other length, or an empty `acno`, is false (the session does not ask it for an empty `acno`). The session compares once, with the first notice it sees that has an `acno` (a notice with an empty `acno` decides nothing and is only handed on), writes one log line (`notice account number: match` or `mismatch`, no number), and from then on `check()` answers `accountNumber: 'match'` or `'mismatch'`; before any notice, or with no stream, it answers `unchecked`. The notice is handed on to the caller whatever the result.
- Code: `packages/brokers/src/meritz/account-match.ts` (`accountNumberMatches`), `packages/brokers/src/meritz/session.ts` (`openMeritz`)
- Tests: `packages/brokers/test/meritz-account-match.test.ts`, `packages/brokers/test/meritz-check.test.ts`

## Known limits
- No ping, idle watch or connect timeout: a connection that stays open but silent is not noticed; the REST sweeps catch what it misses ([followups](../../superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md)).
- A notice has no cumulative filled shares, no execution number and no fee. A cancel notice and an expiry notice are recorded, a refusal notice is not, so how `refused` reads the two reason fields for a real refusal is unmeasured ([followups](../../superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md)).
- The number of sessions per app key, where `WSC00110` arrives (top level or in an ack header; both are read), and whether the server sends its own heartbeat are not documented ([followups](../../superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md)).
- The account check compares only the first notice of a session; a notice of another account later in the same session is not compared ([followups](../../superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md)).
