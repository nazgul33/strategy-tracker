# Shared vision review, set-aside fills, account masking and test samples: design

Date: 2026-12-13. Issues: #186 (VR has neither the keep question nor a Vision review page), #122.e (store dropped fills so one can be brought back), #178 (the review-related part of the shared pending pieces). Owner: the app's single user.

## Intent

The owner wants to know **how often the vision model misreads** screenshots, and to have the **evidence to decide whether to change the prompt or the model**. Today mean reversion (MR) and Infinite Buying (IB) keep a "read vs booked" record only for screenshots the owner chose to keep, so their page shows the cases already noticed, not a rate; a failed read leaves no trace at all. Value Rebalancing (VR) has nothing: `#/vr/vision-review` is a "not available yet" page, and a VR screenshot is deleted at its last decision.

The owner also asked to **rearrange code and database so the three strategies share as much as possible** rather than adding a third copy; to **set aside** VR fills a screenshot dropped by guesswork so one can be brought back (#122.e); to **black out the account number and holder name before any screenshot is stored**; and to **turn a kept screenshot into a test sample** for `scripts/check-vision-samples.ts`.

## Goals

1. One record per vision call (when, which model and prompt version, what came of it), including calls that failed or found nothing.
2. One "what vision read" row per fill read, for every screenshot of every strategy, kept for good (independent of the image).
3. One decision row per confirm, reject, or MR correction applied or dismissed (a row decided twice, after a VR restore, has two).
4. A Vision review page for VR — the same page as MR and IB — with an accuracy summary on top for all three.
5. The keep question on VR's confirm and reject, as IB has it.
6. VR fills dropped by guesswork are set aside, listed, and can be brought back until their cycle ends.
7. No screenshot is ever stored with the account number or holder name visible: masked on arrival for Telegram (before the photo waits in the queue), with the read for the web.
8. A kept screenshot can be marked "use as test sample"; a dev-side script pulls marked screenshots from production into the repository's sample set.

## Non-goals

- Masking anything other than the account number and the holder name (amounts and fees stay; owner ruling).
- Re-masking screenshots stored before this change (the sample popup's manual mask covers the ones that matter).
- Set-aside fills for MR and IB (the shared table supports it; only VR uses it now).
- Editing expected values in the page beyond including or excluding a fill (edit the committed file).

## Anti-goals

- Production must never write into the repository or depend on it; samples travel only by the owner running a script and committing.
- No original (unmasked) screenshot is ever stored, logged or returned — not even while a Telegram photo waits in the queue; only the vision server sees an original.
- MR's and IB's booking behaviour must not change (this is a data-layout change for them, not a rules change), except where a section says so.

## Constraints

- Bun + TypeScript, Hono, Drizzle over MariaDB, React; price in bigint myriadths and fee in integer cents in all three strategies; ids are INT, and the three pending tables have separate auto-increments.
- Migrations are generated (`bun run --cwd apps/server db:generate`); a data-moving statement written by hand must be pinned in a `migration-sql*` test (AGENTS.md).
- The Docker image must build as today; an image library must run in it.
- The Telegram update loop must not wait for a vision call (screenshot reads run on the per-chat reader lane, `apps/server/src/wire/capture-lane.ts`).
- Agent-docs rules (AGENTS.md): every behaviour change updates its topic file; size caps.

## Approaches considered

- **A. Shared tables for calls, reads and decisions across all strategies (chosen by the owner).** `vision_calls`, `capture_reads` and `vision_reviews`; MR's and IB's `detected_*` columns, `mr_vision_reviews` and `ib_vision_reviews` move into them and are dropped. One writer, one "edited" rule, one cleanup, one set of routes and one web flow. Biggest migration.
- B. Merge only the review tables (one `vision_reviews` with a strategy column), keep `detected_*` per pending table, a VR-only set-aside table. Smaller migration; three copies of the read columns remain; failed reads still leave nothing.
- C. VR gets its own copies; code shared through table-parameterised helpers. No MR/IB data migration; contrary to the owner's request.

## Design

### 1. Data

**`vision_calls`** (new): one row per call to the vision service.
- `id`, `called_at`, `source` enum(`telegram`, `web`), `purpose` enum(`read`, `mask`), `strategy` enum(`mr`, `ib`, `vr`) null (known for every read: the picked strategy or the pinned or chosen run's), `run_id` int null (a pinned or chosen run), `model` varchar(128), `prompt_version` char(12) (the first 12 hex characters of the SHA-256 of the prompt text sent, without the "Today is" date), `outcome` enum(`ok`, `empty`, `unparseable`, `incompatible`, `http`, `timeout`, `not-configured`), `detail` varchar(200) null (the one-line, key-masked failure detail a failed read already gets), `fills` int (how many fills it returned), `ms` int (round trip), `image_hash` varchar(128) (the capture claim's hash; links calls of one image).
- Index on (`strategy`, `called_at`).

**`captures`** gains `vision_call_id` int null (the read that produced it; null before this change), `masked` boolean not null default false (bands were applied), and `sample_marked_at` datetime null (see 6). One image can produce several captures (MR and the strategy scope split a screenshot by ticker, one capture per run); they share one call.

**`capture_reads`** (new): one row per fill a read returned, in the order returned.
- `id`, `vision_call_id` (not null), `capture_id` int null (the capture its fill was taken into; null for a fill no capture received: another ticker than a pinned run's, or a ticker with no run), `position` int (0-based in the model's answer), `side`, `ticker`, `shares`, `price` bigint, `fee` int null, `filled_on` date null (null = no date was read), `order_type` varchar(32) null, `order_price` bigint null, `order_price_read` boolean (a price or a 0 was read; distinguishes a market order's 0 from "not read"), `ordered_shares` int null, `order_time` char(8) null, `legacy` boolean default false (see migration), `created_at`.
- `disposition` enum(`row`, `duplicate`, `copy`, `conflict`, `set-aside`, `other-ticker`, `invalid`): became a waiting row; dropped as already known (identity or exact match); dropped as a copy within the screenshot; an MR conflict (same trade at another price, or a grown order: a correction proposal or a conflict line, no row); set aside (a VR guess drop, see 4); no capture took it; refused by validation.
- `pending_strategy` enum(`mr`, `ib`, `vr`) null and `pending_id` int null: the waiting row it became (unique on the pair).
- `correction_id` int null: the MR correction a `conflict` read proposed.
- `cites` json null: for `duplicate`, `conflict` and `set-aside` reads, what it was matched against (entry kind, id, day, shares, price, order price — the shape VR's mark kinds use).
- `set_aside_until` date null (4); `sample_expected` boolean default false (6).
- Indexes on `vision_call_id` and `capture_id`; unique on (`pending_strategy`, `pending_id`).

**`vision_reviews`** (new, shared; replaces `mr_vision_reviews` and `ib_vision_reviews`): one row per decision.
- `id`, `read_id` (not null), `capture_id` int null, `run_id`, `outcome` enum(`confirmed`, `rejected`), `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `final_order_price` (null for a reject), `fee_overridden` boolean, `decided_at`.
- An applied MR correction writes `confirmed` with the proposed values as final (the read was right); a dismissed one writes `rejected` (the read was wrong).
- No unique index on `read_id`: a restored VR row decided again adds a row; the latest decision wins in the summary and the card.
- Indexes on `capture_id` and (`run_id`, `decided_at`).

**The pending tables** lose their read copies: `mr_pending_fills.detected_*`, `detected_at`, `fee_override`; `ib_pending_fills.detected_*`, `detected_at`. A pending row's read values are its `capture_reads` row (by `pending_strategy`, `pending_id`). VR's live columns stay (VR never had read copies).

**Migration** (generated DDL plus hand-written data statements, pinned by a `migration-sql` test and a DB test of the move on real-shaped rows): create the tables; one `vision_calls` row per existing capture that has reads (`model` and `prompt_version` unknown: `'unknown'`, outcome `ok`); for every MR and IB pending row with read values, its `capture_reads` row (`disposition = 'row'`; IB: `filled_on` null when `date_read` is false); for every VR row a read from its current columns with `legacy = true` (VR never stored its reads; excluded from the summary); every `mr_vision_reviews` and `ib_vision_reviews` row into `vision_reviews`, linked to the read of its `pending_fill_id`; then drop the old columns and tables. MR rows from before 0008 (no read values) get no read and no record.

### 2. Server

- **Every vision call writes its `vision_calls` row** (the screenshot read in the routing core, `makeCaptureRouting`; the mask call of 3; the Settings "Test connection" probe does not), whatever its outcome — a failed or empty read included, with the strategy and run it was for.
- **Intake** (MR `ingestCapture`, IB intake, VR `ingestVrCapture`) writes its capture's `capture_reads` rows in the same transaction as its waiting rows (VR: `insertCapture`), each with its disposition and links; fills no capture received are written by the routing core with `capture_id` null. The capture row gets `vision_call_id` and `masked`.
- **The same screenshot sent again** is refused as today (`duplicate` take-in) and writes no reads (its call row still records the call). When VR reads a capture again (one that produced no waiting row), the set-aside list shows only the newest call's reads of that capture.
- **One decision writer** (`apps/server/src/domain/vision-records.ts`, new): `freezeDecision(tx, { read, outcome, final, feeOverridden }, keep)` inside every decision's transaction for all three strategies and for MR correction apply and dismiss. MR's confirm and reject become one transaction each (as IB's are), so MR's boot repair (`refreezeKept`) and the `archived: false` answer go away. Confirm all (IB, VR) writes its records in its transaction and never keeps. A missing image never blocks a record.
- **One "edited" rule**: a decision is edited when any of side, shares, price, date, fee, order price of the final differs from the read; the fee counts only when a fee was read or the owner set one (`fee_overridden`). The list views' `edited` (MR, IB, VR pending rows) use the same rule against the read row.
- **One image rule** (`dropImageIfDone`, shared): a capture's image is deleted when no waiting row of any strategy points to it, no set-aside read of it is still listed, it is not kept, and it is not marked as a sample. Calls, reads and records are never deleted with the image. The orphan sweep (`sweepOrphans`) uses the same rule and no longer deletes records.
- **One set of routes**: `GET /api/vision-reviews?strategy=mr|ib|vr` (kept captures of that strategy with their reads and latest decisions), `DELETE /api/vision-reviews/:captureId` (deletes the image and lowers keep; calls, reads and records stay; 409 while marked as a sample), `GET /api/vision-reviews/summary?strategy=&from=&to=` (5), `POST`/`DELETE /api/vision-reviews/:captureId/sample` and `POST /api/vision-reviews/:captureId/mask` (6). The IB copies (`apps/server/src/http/routes/ib-vision-review.ts`, `apps/server/src/db/repos-ib-vision.ts`, `/api/ib/vision-reviews`) are removed; the web moves to the shared route.
- **VR keep question**: `POST /api/vr/runs/:id/pending/:pid/confirm|reject` accept `keepImage` (as IB's); the VR pending list gains `imageKept` and `edited`.

### 3. Masking

**Owner ruling 2026-12-14 (binding; it replaces the coordinate-based band below).** The live check showed the model cannot place the account bar: in 11 reads of `IMG_2103` (bar at about 120-165 of 1000) three bands missed it entirely and at temperature 0 all ten reads answered 280-320, blacking out the trade date and leaving the account visible; but it reliably says whether an account number or holder name is shown (11/11 and 10/10 on `IMG_2103`, none on the cropped samples). So the prompt asks only `accountShown: true|false`, no coordinates; when true, the top 18% of the image height is blacked out, full width, in the displayed orientation (`maskTop`, `MASK_TOP_FRACTION`); when false the image is stored as it is. A reply with no boolean is a failed check, as a missing list was. The bullets below that speak of `private` boxes, margins and `maskBands` are superseded; the Telegram flow, the web flow, stored images, the library and the known limit stand.

- **The prompt** asks the model to also return `private: [{ what: "account number" | "holder name", box: [x1, y1, x2, y2] }]`, coordinates normalised to 0–1000 (verified on `IMG_2103`: the rows are placed vertically within about 1%; horizontally not reliably). `extractFills` returns it with the fills; an invalid entry is ignored.
- **The band**: for each entry, a full-width black band from `y1` to `y2` with a margin of 1% of the image height on both sides (in mPOP the account bar is a row of its own, so a band hides nothing the fills need). One shared function `maskBands(image, bands)` does it for every path.
- **Telegram (masked on arrival)**: a photo is masked before it is parked in the queue. On arrival the bot runs a **mask call** (`purpose = 'mask'`: the same prompt's privacy part only, or a short dedicated prompt — the builder's call — under the vision time limit) **on the chat's reader lane, off the update loop and in arrival order**; the photo is held in memory meanwhile and counted in `captureInflight` (so the morning wait and shutdown see it); then the masked image is parked and the queue goes on as today. The later read of a parked photo uses the masked image (its bands may be reported again and applied again; harmless). If the mask call fails or times out, nothing is parked and the owner gets one line: "The screenshot could not be checked for personal data, so it was not kept. Send it again." (en/ko). A pinned photo is masked the same way before it is parked. With vision not configured the existing `vision-not-configured` answer comes first, as today.
- **Web**: the upload is not stored before its read, so the read's `private` boxes are applied before the image is stored.
- **Stored images** are only ever the masked bytes; MR's per-run copies of one screenshot are all made from them; `captures.masked` is true when a band was applied. A type the image library cannot decode is refused with the same "could not be checked" line rather than stored unmasked.
- **Image library**: the builder picks `sharp` if it installs and runs in the Docker image with Bun, else pure-JS decoders (JPEG and PNG must be masked; for WebP and GIF the refusal above applies if they cannot be decoded). Re-encoding keeps the type, JPEG quality 90.
- **Known limit**: a photo held in memory during its mask call is lost if the server stops within the 8 s shutdown wait (the owner sends it again); a stop mid-read of a parked photo is safe as today.
- `scripts/check-vision-samples.ts` also checks that `IMG_2103`'s account bar is reported (a band covering 14–16.5% of the height) and that the cropped samples report none.

### 4. Set-aside fills (VR, #122.e)

- A VR fill dropped by a guess (a heuristic drop; not an identity drop or a copy) is stored as a read with `disposition = 'set-aside'`, its `cites`, and `set_aside_until` = the last day of the VR cycle its trade date falls in (the current cycle when no date was read).
- A screenshot whose fills were all dropped is stored (masked) when at least one of them was set aside.
- The VR Pending tab gets a "Set aside" list next to the Rejected list: each read with its values, what it was matched against (worded with VR's mark kinds), the screenshot link, and "Bring back". Listed while `set_aside_until` has not passed.
- "Bring back" (under the run lock, refused on a closed run): creates a waiting row from the read (marked as a possible duplicate citing the matched entry), sets the read's disposition to `row` with its `pending_id`. The capture's shown record of that drop is kept (it keeps protecting the matched fill from Confirm all's replace).
- The Telegram reply and the upload result, which already name guess drops (#293), add "set aside: bring it back on the Pending tab" (en/ko).

### 5. The page and the accuracy summary

- `#/vr/vision-review` renders the shared `VisionReviewPage`; the three sources become one lookup by strategy (`apps/web/src/routes.ts`, `apps/web/src/App.tsx`).
- **Summary** at the top for each strategy: a period selector (last 7 days, 30, 90, all) and, for that strategy's calls and non-legacy reads in the period: reads attempted, failed by outcome (empty, unparseable, incompatible, http, timeout), fills read, became rows, booked as read, booked edited (with a count per field: side, shares, price, date, fee, order price), rejected, conflicts (MR: applied, dismissed), set aside, dropped as duplicates; mask calls and their failures on one line; and the same numbers split by model and prompt version when more than one appears. A fill decided twice counts by its latest decision.
- **Cards** as today, plus the model and prompt version, a "masked" note, and a "test sample" badge when marked.

### 6. Test samples

- A card's "Use as test sample" opens a popup: a warning that the screenshot and its expected values will go into the repository and its history; the stored image at full width; a drawing tool to drag black rectangles over anything still private (`POST …/mask` applies them on the server with `maskBands`'s code and replaces the stored bytes); the expected fills, one line per read of the call, with an include checkbox (pre-ticked for confirmed reads — expected = the final booked values — and for duplicate, conflict and set-aside reads — expected = as read; unticked for rejected and other-ticker reads); and "Mark as sample". Marking stores `sample_marked_at` and `sample_expected` on the chosen reads and keeps the image.
- `GET /api/vision-samples` (authenticated like every route) lists marked captures with the image's address and their expected fills (side, ticker, shares, price, date, order type, order price, ordered shares, order time).
- **Expected means "at least these"**: an unticked fill is ignored, so a sample passes when every expected fill is read and other fills on the image do not fail it. `compareRead` gains this mode for pulled samples; the hand-built samples keep "exactly these".
- `scripts/pull-vision-samples.ts` (dev side): reads `SAMPLES_SERVER_URL` and the app password from the environment (never printed), logs in, downloads every marked sample not yet in the repository into `resources/trade_images/samples/<captureId>.<ext>`, and appends its expected entry to the check script's table — which moves from `scripts/check-vision-samples-expected.ts` to `resources/trade_images/expected.json` so the script can append. `--skip <captureId>` leaves one out; nothing changes on the server. The owner reviews the diff and commits.

### 7. Web

- One keep-question hook (`useKeepAsk`, generic over `{ hasImage, imageKept, edited }`) used by MR, IB and VR; MR's `PendingTable` moves to it where its stage machine allows (the builder decides how far; MR's behaviour stays).
- VR's confirm and reject ask the keep question as IB's do; Confirm all does not.
- The shared page with the summary, the card additions, the sample popup with its drawing tool, the VR "Set aside" list; every new string in en and ko.

## Decided, and left to the builder

Decided by the owner: the purpose (misread rate and evidence for prompt and model changes); approach A; failed reads count (one record per call); test samples via mark-in-production and a dev-side pull; set-aside fills listed until their cycle ends; mask only the account number and holder name; Telegram photos masked before they wait in the queue (a mask call on arrival); a warning popup with manual masking when marking a sample.

The controller's calls (the owner may correct them): calls, reads and records kept independently of the image; model and prompt version per call; a full-width band per reported row with a 1% margin; a failed mask call keeps nothing; a resent screenshot writes no reads; set-aside for VR only and only the newest call's reads listed; the shown record stays on bring back; MR conflicts as their own disposition, correction apply and dismiss as decisions; the review-page delete removes only the image; the sample popup's expected-values rules and "at least these" matching; the summary's periods and counts; legacy VR reads excluded from the summary.

Left to the builder: the image library (within 3's rule), the mask call's prompt, file splits, how far MR's keep flow moves to the shared hook, the drawing tool's details, the summary's layout, the plan's task order.

## Risks

- The migration moves MR and IB data and drops columns: a DB test on real-shaped rows and a pinned SQL test; deploy after a backup.
- The model's reported rows can drift with a model change; the check script guards it, the sample popup is the safety net.
- Every Telegram photo costs one more vision call (the mask call) and its few seconds; the reader lane keeps the bot answering meanwhile.
- Records grow without bound (one small row per call and per fill read); at this app's volume, thousands of rows a year.

## As built
Where the build differs from the text above:
- Migrations are 0052 (create the tables and move the data), 0053 (`vision_calls.invalid`, the count of rows validation refused per call), 0054 (`capture_choices.masked` and `image_hash`) and 0055 (drop the old columns and tables); one release applies all four.
- Routes beyond the text: `GET /api/vision-reviews/:captureId/sample-reads` (the reads of a screenshot for the sample popup); the summary route takes `days=7|30|90|all` besides `from` and `to`. `GET /api/vision-reviews` needs `?strategy=`; `/api/ib/vision-reviews` is gone.
- (Before K3.) A model answer of `private: null` means "no privacy answer" (the photo is refused, not kept); an `invalid` disposition is reserved and never written (VR writes `copy`, counted as dropped as duplicates).
- The image hash of a capture, a read call and a mask call is of the bytes that arrived, before masking (the model's boxes vary, so a hash of the masked image would not catch a resend); on Telegram it is kept in `capture_choices.image_hash`.
- A date typed over a missing read date is not an edit; the summary counts "date not read" and "fee not read" apart from edits. `fee_overridden` is true when the owner's fee differs from the read fee.
- Set-aside fallbacks (the spec leaves them open): no spanning cycle uses the newest cycle's end; no cycle uses today plus 13 days.
- A manual black-box mask also replaces the sibling copies of the same screenshot (MR per-run copies).
- A pulled sample's `today` is the New York day of its call.
- MR's confirm is not one transaction end to end: the order flip, the decision and the keep are.
- Masking is the owner's ruling of 2026-12-14, not the boxes above: the read answers `accountShown` (a boolean, null when absent: refused) and `maskTop` blacks out the top 18% when it is true (`apps/server/src/domain/mask-top.ts`; `maskBands`, `PrivateBox`, `MASK_MARGIN` and the band check of `scripts/check-vision-samples.ts` are gone; its `account` is a boolean).
