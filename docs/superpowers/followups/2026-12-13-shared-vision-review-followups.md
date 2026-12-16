# Shared vision review: followups

Spec `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (see its "As built"), plan `docs/superpowers/plans/2026-12-13-shared-vision-review.md`.

## Built
- One record per vision call (`vision_calls`), per fill read (`capture_reads`) and per decision (`vision_reviews`) for MR, IB and VR; one record writer inside every decision's transaction; one image rule, one route set (`/api/vision-reviews`) and one web page for all three strategies.
- An accuracy summary (7, 30, 90 days or all) with the edited rate, failures by kind and the per-model and per-prompt table.
- VR reads are recorded; VR has the keep question and set-aside fills (a read that matches an entry the run already has is set aside until its cycle ends and can be brought back on the Pending tab; #186, #122.e).
- Account masking before any screenshot is stored (a mask call on Telegram arrival, the web read's own boxes, `sharp` for the black bands), with a manual black-box tool.
- Test samples: mark a kept screenshot as a sample with its expected fills, pull the samples from production with `scripts/pull-vision-samples.ts`.

## Deploy notes
- Migrations 0052 (create the three tables and move the data), 0053 (`vision_calls.invalid`), 0054 (`capture_choices.masked`, `image_hash`) and 0055 (drop the old columns and tables) ship in ONE release. Before deploying take a backup and run the count query in [`docs/agentic_dev/shared/migrations-2.md`](../../agentic_dev/shared/migrations-2.md) (0055 loses reviews that 0052 could not move). Recovery is the backup.
- `sharp` was verified in an emulated linux/amd64 `oven/bun:1` container as the `bun` user, but the full amd64 image build could not run on the Apple-silicon build host (the emulated `bun install` crashes, also on the base commit). Check `sharp` on the real built image before the first deploy (the command is under K1 below).
- Each Telegram photo now costs one extra vision call: the mask call reuses the full read prompt. A short dedicated prompt is a later optimisation.
- Routes beyond the spec: `GET /api/vision-reviews/:captureId/sample-reads`; the summary route takes `days=7|30|90|all` besides `from` and `to`. `GET /api/vision-reviews` without `?strategy=` is 400; `/api/ib/vision-reviews` is gone.
- Reload the web app after the deploy (new pages and routes).

## Deferred (collected from the tasks and reviews)
- **Done 2026-12-15 (confirm checked, wave 4, M1):** `inTransaction` runs MR's booking writes in one database transaction (`apps/server/src/db/transaction.ts`), proved on MariaDB in `apps/server/test/db-mr-confirm-checked.test.ts`; the press uses it, the one-fill confirm route does not yet. Before: MR booking is not one transaction: only the order flip, the decision and the keep are. A crash after the flip leaves the row confirmed with its decision and no fill (see the R2 section).
- Expired set-aside images are released only at start-up or at the next decision of their capture (see V1).
- The mask call costs a whole read per photo, and a mask job waits behind a read of its chat in flight.
- The `invalid` disposition is reserved: fills that fail validation are dropped inside `extractFills`, and `vision_calls.invalid` counts the refusals per call. VR writes `copy` (`vrIntakeReads`); the MR and IB matchers have no copy case.
- The intake `call` and `recordCall` are optional parameters (so older tests stay unchanged); production always passes them.
- A confirmed decision with no booked values (old data) is skipped by the summary; the mask line counts every mask call of the period for all strategies (mask calls have no strategy).
- An inverted model box is dropped, not masked; animated GIFs keep their first frame; re-encoding drops all metadata.
- A pulled sample's `today` is the New York day of its call; it only moves the model's 45-day window.
- Old `vision_reviews` name reuse: a DB test that lists tables and expects the pre-0015 name absent needs the exemption.

## Korean texts for the owner's review
Every new ko string of this branch (two old keys, `keepRecordFailedBooked` and `keepRecordFailedRejected`, were removed).

Telegram (`packages/telegram/src/i18n-capture.ts`):

| Key | en | ko |
| --- | --- | --- |
| `capture-not-checked` | The screenshot could not be checked for personal data, so it was not kept. Send it again. | 스크린샷에서 개인정보를 확인하지 못해 보관하지 않았습니다. 다시 보내 주세요. |
| `capture-checking` | Checking the screenshot for personal data. Try again in a moment. | 스크린샷에서 개인정보를 확인하는 중입니다. 잠시 후 다시 시도하세요. |
| `vr-capture-set-aside` | Set aside until the cycle ends: {n}. Bring one back on the run's Pending tab if it is new. | 사이클이 끝날 때까지 보류한 체결: {n}건. 새 체결이라면 런의 '확인 대기' 탭에서 되살리세요. |

Web (`apps/web/src/i18n/ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `upload.notChecked` | The screenshot could not be checked for personal data, so it was not kept and nothing was added. Upload it again. | 스크린샷에서 개인정보를 확인하지 못해 보관하지 않았고 추가된 것은 없습니다. 다시 올려 주세요. |
| `upload.vrSetAside` | {count} set aside until the cycle ends: bring one back on the Pending tab if it is new. | {count}건은 사이클이 끝날 때까지 보류했습니다. 새 체결이라면 확인 대기 탭에서 되살리세요. |
| `visionReviewCall` | Model {model}, prompt {version} | 모델 {model}, 프롬프트 {version} |
| `visionReviewErr.invalidRects` | Draw at least one black box over the picture first. | 먼저 사진 위에 검은 상자를 하나 이상 그리세요. |
| `visionReviewErr.sampleMarked` | This screenshot is a test sample. Remove the sample mark first. | 이 스크린샷은 테스트 샘플입니다. 먼저 샘플 표시를 해제하세요. |
| `visionReviewErr.undecodable` | This picture type cannot be masked here. | 이 사진 형식은 여기서 가릴 수 없습니다. |
| `visionReviewMasked` | Private data masked | 개인정보 가림 |
| `visionReviewSample` | Test sample | 테스트 샘플 |
| `visionSampleApplied` | Black boxes applied. | 검은 상자를 적용했습니다. |
| `visionSampleApply` | Apply black boxes | 검은 상자 적용 |
| `visionSampleApplyFirst` | Apply or undo the black boxes before marking. | 표시하기 전에 검은 상자를 적용하거나 취소하세요. |
| `visionSampleApplyNote` | Applying replaces the stored picture. The original is not kept. | 적용하면 저장된 사진이 바뀝니다. 원본은 남지 않습니다. |
| `visionSampleBooked` | Booked: {side} {shares} at {price}, {date} | 장부: {side} {shares}주, {price}, {date} |
| `visionSampleDisp.conflict` | Conflict | 충돌 |
| `visionSampleDisp.copy` | Copy | 중복 줄 |
| `visionSampleDisp.duplicate` | Already known | 이미 있음 |
| `visionSampleDisp.invalid` | Refused | 거부됨 |
| `visionSampleDisp.other-ticker` | Other ticker | 다른 종목 |
| `visionSampleDisp.row` | Not decided | 미결정 |
| `visionSampleDisp.set-aside` | Set aside | 보류 |
| `visionSampleDraw` | Draw black boxes | 검은 상자 그리기 |
| `visionSampleDrawHint` | Drag on the picture to draw a box over anything private. | 개인 정보 위를 끌어서 상자를 그리세요. |
| `visionSampleDrawStop` | Stop drawing | 그리기 끝내기 |
| `visionSampleExpected` | Expected fills | 기대하는 체결 |
| `visionSampleExpectedHint` | Tick the fills the read must give. Other fills on the picture are ignored. | 인식 결과에 나와야 하는 체결을 선택하세요. 사진의 다른 체결은 무시합니다. |
| `visionSampleMark` | Mark as sample | 샘플로 표시 |
| `visionSampleNoneTicked` | Tick at least one fill. | 체결을 하나 이상 선택하세요. |
| `visionSampleTitle` | Use as test sample | 테스트 샘플로 사용 |
| `visionSampleUndo` | Undo last box | 마지막 상자 취소 |
| `visionSampleUnmark` | Remove sample mark | 샘플 표시 해제 |
| `visionSampleUse` | Use as test sample | 테스트 샘플로 사용 |
| `visionSampleWarning` | This screenshot and its expected values will go into the code repository and stay in its history. Cover anything private first: account number, name, balances. | 이 스크린샷과 기대값은 코드 저장소에 들어가며 저장소 이력에 계속 남습니다. 먼저 개인 정보(계좌번호, 이름, 잔액)를 가려 주세요. |
| `visionSampleWarningTitle` | Personal data | 개인 정보 |
| `visionSummaryAsRead` | Booked as read | 읽은 그대로 기록 |
| `visionSummaryByVersion` | By model and prompt | 모델·프롬프트별 |
| `visionSummaryCalls` | Reads attempted | 읽기 시도 |
| `visionSummaryConflicts` | Conflicts | 충돌 |
| `visionSummaryConflictsSub` | applied {applied} · dismissed {dismissed} | 적용 {applied} · 기각 {dismissed} |
| `visionSummaryDateNotRead` | Date not read | 날짜 못 읽음 |
| `visionSummaryDuplicates` | Dropped as duplicates | 중복으로 제외 |
| `visionSummaryEdited` | Booked edited | 수정해서 기록 |
| `visionSummaryEditedBy` | side {side} · shares {shares} · price {price} · date {date} · fee {fee} · order price {orderPrice} | 구분 {side} · 수량 {shares} · 가격 {price} · 날짜 {date} · 수수료 {fee} · 주문가 {orderPrice} |
| `visionSummaryEditedRate` | Edited: {edited} of {booked} booked ({percent}%) | 기록 {booked}건 중 {edited}건 수정 ({percent}%) |
| `visionSummaryFailed` | Failed | 실패 |
| `visionSummaryFailedBy` | empty {empty} · unreadable {unparseable} · incompatible {incompatible} · HTTP error {http} · timed out {timeout} | 빈 응답 {empty} · 해석 불가 {unparseable} · 호환 불가 {incompatible} · HTTP 오류 {http} · 시간 초과 {timeout} |
| `visionSummaryFeeNotRead` | Fee not read | 수수료 못 읽음 |
| `visionSummaryFills` | Fills read | 읽은 체결 |
| `visionSummaryInvalid` | Refused by validation | 검증에서 거부 |
| `visionSummaryMask` | Telegram privacy checks: {calls}, {failed} failed | 텔레그램 개인정보 확인: {calls}회, 실패 {failed}회 |
| `visionSummaryModel` | Model | 모델 |
| `visionSummaryNotConfigured` | {count} not set up | 미설정 {count} |
| `visionSummaryOfReads` | of {count} reads | 읽은 {count}건 중 |
| `visionSummaryOpen` | Not decided yet | 아직 결정 안 됨 |
| `visionSummaryOpenHint` | waiting rows and open conflict reads | 확인 대기 행과 열린 충돌 인식 |
| `visionSummaryPeriod` | Period | 기간 |
| `visionSummaryPeriod30` | Last 30 days | 최근 30일 |
| `visionSummaryPeriod7` | Last 7 days | 최근 7일 |
| `visionSummaryPeriod90` | Last 90 days | 최근 90일 |
| `visionSummaryPeriodAll` | All time | 전체 |
| `visionSummaryPrompt` | Prompt | 프롬프트 |
| `visionSummaryReads` | Reads recorded | 기록된 인식 |
| `visionSummaryReadsHint` | every read kept, other tickers and copies too | 다른 종목·복사본 포함 전체 |
| `visionSummaryRejected` | Rejected | 반려 |
| `visionSummaryRejectedHint` | May include correct reads you did not want. | 원치 않던 올바른 인식도 포함될 수 있습니다. |
| `visionSummaryRows` | Became waiting rows | 확인 대기로 들어감 |
| `visionSummarySetAside` | Set aside | 보류 |
| `visionSummaryTitle` | Reading accuracy | 인식 정확도 |
| `vr.setAsideBring` | Bring back | 되살리기 |
| `vr.setAsideClosed` | Run closed: a set-aside fill cannot be brought back. | 종료된 런입니다. 보류한 체결은 되살릴 수 없습니다. |
| `vr.setAsideColMatched` | Taken as the same as | 같은 것으로 본 항목 |
| `vr.setAsideColUntil` | Listed until | 보관 기한 |
| `vr.setAsideEmpty` | No fills are set aside. | 보류한 체결이 없습니다. |
| `vr.setAsideEntryBooked` | a booked fill | 기록된 체결 |
| `vr.setAsideEntryRejected` | a rejected row | 반려된 행 |
| `vr.setAsideEntryWaiting` | a waiting row | 확인 대기 중인 행 |
| `vr.setAsideHint` | Fills a screenshot read that were taken as the same as an entry the run already has, so they were not added. They stay here until the last day of their cycle; bring one back if it is really a new fill. | 스크린샷에서 읽었지만 이 런에 이미 있는 항목과 같은 것으로 보아 추가하지 않은 체결입니다. 사이클의 마지막 날까지 여기에 남으며, 실제로 새 체결이라면 되살리세요. |
| `vr.setAsideMatched` | {entry}: {shares} @ {price} on {date}{order} | {entry}: {shares}주 @ {price} ({date}){order} |
| `vr.setAsideOrderPart` |  (order price {price}) |  (주문가 {price}) |
| `vr.setAsideTitle` | Set aside | 보류한 체결 |
| `vrErr.vr-not-set-aside` | This fill is no longer set aside: it was already brought back, or its cycle has ended. | 이 체결은 더 이상 보류 상태가 아닙니다. 이미 되살렸거나 사이클이 끝났습니다. |


## K1 (masking)
- The production image (linux/amd64) was not built end to end with `sharp`: `docker buildx build --platform linux/amd64` on the Apple-silicon build host runs `bun install` under emulation, which crashes (exit 139) with and without `sharp`. `sharp` alone was installed and run as the `bun` user in an emulated `linux/amd64` `oven/bun:1` container (`bun install --production --linker=hoisted`, then a JPEG encode and read): it works; the install adds only the glibc packages (about 19.5 MB of `node_modules/@img`). Before the first deploy, run `docker run --rm --platform linux/amd64 <image> bun -e "await require('sharp')({create:{width:2,height:2,channels:3,background:'#000'}}).jpeg().toBuffer()"` against the image `prod_helpers/build_and_push.sh` builds.
- A non-table screen with the account bar (holdings, order screen) has no sample: only `IMG_2103.PNG` has an account bar, and no sample shows it on a non-table screen. Add one when a sample is next collected.

## K3 (masking by an account answer, owner ruling 2026-12-14)
- Evidence: 11 sampled reads of `IMG_2103` (account bar at about 120-165 of 1000): 3 bands missed the bar entirely (105-129, 210-242, 223-250), and at temperature 0 all 10 reads answered 280-320, which blacks out the trade date and leaves the account visible. The yes/no answer was reliable: 11/11 and 10/10 "shown" on `IMG_2103`, none on the 11 cropped samples across many runs. Hence no coordinates: `accountShown`, then the top 18%.
- Known limit: a model false "yes" on a cropped table screenshot blacks out its top 18%. On Telegram the read happens after masking, so the fill rows in that band would be lost for good; the live check's cropped samples (`scripts/check-vision-samples.ts`) guard it, not the code.
- Live check after K3 (controller, 3 runs): 12/12 PASS each, `IMG_2103` read true and the cropped samples false.
- The reverse risk: a model false "no" on a screenshot with an account stores it unmasked; only the live check guards it.
- The 18% is an assumption about this phone and this broker layout (the account bar sits in the top ~16%); `MASK_TOP_FRACTION` in `apps/server/src/domain/mask-top.ts` is the one constant to change for another layout.

## R2 (decisions, image rule, routes)
- **Done 2026-12-15 (confirm checked, M1), for the press:** thread a transaction through MR's booking repos (`bucketRepo.saveState`, `fillRepo.insert`, `ledgerRepo.insert`, the order flip), as IB's `store` callback does, so the MR confirm is one transaction end to end; today only the flip, the decision and the keep are (a crash after the flip leaves the row confirmed with its decision and no fill).
- `applyCorrection` rebooks the fill before its flip-and-decisions transaction (see the known limit in `docs/agentic_dev/strategies/mr/capture-confirm.md`); building the decisions before the rebook would leave only a database failure in the window.
- Decisions moved by migration 0052 keep the old `fee_overridden` meaning (any `feeCents`, null included); the P1 summary may accept that or read them as before.

## V1 (VR reads, decisions, keep question, set-aside fills)
- An expired set-aside capture's image is released only at the next start-up or the next decision of its capture. A daily `sweepOrphans` was left out because it could race an intake that has not stored its image yet; if retention matters, make the sweep skip images younger than the intake's longest read.
- A bring back does not work the mark out again against what the run has now (it keeps the mark the drop cited).
- A read of another run answers 409 `vr-not-set-aside` on bring back, not 404.
- The projected set-aside day of a held run assumes the anchored schedule; a re-anchoring roll can start later, so such a drop may be listed a little short of its cycle.
