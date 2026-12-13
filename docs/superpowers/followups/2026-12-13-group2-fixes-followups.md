# Group 2 fixes (stale tabs, stored closes, IB cycle ends): followups

Decisions and rulings: `docs/superpowers/decisions/2026-12-13-group2-fixes.md`. Plan: `docs/superpowers/plans/2026-12-13-group2-fixes.md`. Issues: #134, #140, #139.

## What was built

- **A1** (#134 a-d, focus): Add funds is a compare-and-set on `fromPoolCents` (409 `pool-changed`, 400 `invalid fromPoolCents`); Edit run posts `/gaps` only when a gap or the cut-loss changed; the pool update and its audit and ledger rows share one transaction; the morning plan re-reads the run inside its lock and skips a run paused or closed meanwhile; the Run page re-reads on focus; a save with nothing to send shows a nothing-changed note.
- **A2** (#134 N1, N2): the IB and VR settings forms send only changed fields; the server merges the body over the stored run under the lock and validates the merged settings; an unchanged form sends nothing and says so.
- **C1** (#140.7, N2): IB reverse mode carries the warning `gap-closes` when one of the five previous trading days has no stored close (Telegram, web, simulator; en/ko).
- **D1** (#140 N1): the dashboard shows a split-held MR or VR run as "split hold, answer first" and marks its strategy's total incomplete.
- **E1** (#139 N1, N2, 139.c): an IB `split` answer that takes shares to 0 counts as a sale and writes off the cost of the removed shares; `IB_ENGINE_VERSION` 5 to 6.
- **E2** (#139 N3, N4, 139.a, N5, N6): the Cycles tab's `ended` and end date come from the replay; a settings save never writes onto an ended cycle; `no-funds` is sent once per cycle end; R4: a `splits` change on a no-funds run is refused (409 `ib-run-no-funds`); the accepted-end workaround and the two cash thresholds are documented.
- **E3** (#139.d): a correction across a sell-out can `rebookLater`: the later fills move into the next cycle in one transaction, one confirm step through the 409's `later`; a move that would end the next cycle too is refused (422 `ib-rebook-ends-next-cycle`).
- **E4** (#139.g): the cycle-end dialog can add the day's other fills with the sale (`alsoFills` on the add route); the 201 carries `endedCycle`; refused with `rebookLater` (`ib-also-with-rebook`) and for an end elsewhere (`ib-also-end-elsewhere`).

## Deploy notes

1. **No migration.**
2. **`IB_ENGINE_VERSION` 5 to 6.** An IB log row sent before the deploy is read as logged only: its check answers 409 `ib-log-not-checkable` until the next 04:30 writes version 6 rows.
3. **R2: check the production database before starting the new container** (the first read on the new image, the 04:30 job, the dashboard, the run page or any write, opens the next cycle and locks the ended one, after which `rebookLater` can no longer move its later fills). If the query finds a run, fix it first: on the old image delete the fills dated on or after the split, deploy, then add them again (they land in the next cycle). A stored IB `split` answer that takes a position with shares to 0 and had no sale is now read as a cycle end (a sale, with the cost written off). Fills dated on or after such an answer end up in the ended cycle's rows, and the next cycle opens with the cash only when no fill follows the answer. Find the candidates (the share count is the run-wide net of fills before the split, so it ignores earlier corrections and earlier cycles; open each hit in the app to confirm):

   ```sql
   SELECT c.run_id, c.id AS correction_id, c.effective_on, c.ratio_num, c.ratio_den,
          s.net_shares,
          (SELECT COUNT(*) FROM ib_fills f WHERE f.run_id = c.run_id AND f.filled_on >= c.effective_on) AS fills_on_or_after
   FROM ib_corrections c
   JOIN (
     SELECT c2.id AS cid,
            COALESCE((SELECT SUM(CASE WHEN f.side = 'buy' THEN f.shares ELSE -f.shares END)
                      FROM ib_fills f WHERE f.run_id = c2.run_id AND f.filled_on < c2.effective_on), 0) AS net_shares
     FROM ib_corrections c2 WHERE c2.kind = 'split'
   ) s ON s.cid = c.id
   WHERE c.kind = 'split' AND c.ratio_den > 0 AND s.net_shares > 0
     AND FLOOR(s.net_shares * c.ratio_num / c.ratio_den) = 0
   ORDER BY c.run_id, c.effective_on;
   ```

   A row with `fills_on_or_after > 0` is the one that changes: the replay ends that cycle on the split and the later fills stay in its rows. Decide per run before the deploy (for example, delete the later fills and add them again after the deploy, so they land in the next cycle).
4. **Reload the web bundle.** `POST /runs/:id/pool` now requires `fromPoolCents`; an old tab gets 400 `invalid fromPoolCents`.

## Deferred

- **134 N3**: row edits (a fill's edit) overwrite the whole row; not changed.
- **139.d, 139.g**: the remaining write paths ("Confirm all", "Filled as assumed", the Telegram settles and corrections) still answer the old way; they are named in `docs/agentic_dev/strategies/ib/writes.md` under Known limits.
- **E3 re-review Minor 2**: a 409 or 422 with `movable: false` does not say why the later fills cannot be moved; the text only says they cannot be moved from here.
- **E1 Minor 5**: an old `manual` correction that zeroes the shares without `cashCents` still counts as a sale with no write-off.
- **A1 Minor 3**: Edit run sends the other two fields as loaded when one changes; if another tab changed one of them meanwhile, this dialog reverses it (a known limit of ruling 2; the focus refresh does not update the loaded values).
- **E2 Minor 3**: a failed first no-funds send is not retried (the skipped row counts as told); the web banner stays.

## Korean texts for review

New Korean strings (`apps/web/src/i18n/ko.json`, `packages/telegram/src/i18n-ib.ts`); the wording of `ibErr.ib-fill-after-cycle-end` changed.

| Key | en | ko |
| --- | --- | --- |
| `dash.rowSplitHold` | split hold, answer first | 분할 보류, 먼저 답하세요 |
| `dash.totalSplitHold` | Incomplete: the shares of a run held for a split are not counted until you answer the split. | 합계가 불완전합니다: 분할로 보류된 런의 주식은 분할에 답하기 전까지 합계에 포함되지 않습니다. |
| `ib.cycleEnd.addFills` | Add the day's other fills | 그날의 다른 체결 추가 |
| `ib.cycleEnd.alsoAnother` | Add another fill | 체결 하나 더 추가 |
| `ib.cycleEnd.alsoRemove` | Remove | 삭제 |
| `ib.cycleEnd.alsoHint` | These fills of {date} are booked together with this one, in this order, and checked as one day. Cycle {seq} still ends only if the day's fills together leave no shares. | {date}의 이 체결들은 이 기록과 함께 이 순서대로 기록되고 하루치로 함께 검사됩니다. 그날의 체결을 모두 합쳐 보유 주식이 남지 않을 때만 {seq}번째 사이클이 끝납니다. |
| `ib.cycleEnd.later` | {n} later fill(s) dated on or after {date} move into cycle {next} with this change, keeping their dates, prices and fees. | 이 변경과 함께 {date} 또는 그 이후 날짜의 체결 {n}건이 날짜, 가격, 수수료는 그대로 유지한 채 사이클 {next}(으)로 옮겨집니다. |
| `ib.fill.alsoContinues` | Booked with the day's other fills. They leave shares held, so the cycle did not end and goes on. | 그날의 다른 체결과 함께 기록했습니다. 보유 주식이 남아 사이클은 끝나지 않고 이어집니다. |
| `ib.warning.gapCloses` | The stored closes skip a trading day, so the five-day price includes an older close. | 저장된 종가가 거래일을 건너뛰고 있어 닷새 평균 가격에 더 이전 종가가 들어갔습니다. |
| `ib-warn-gap-closes` (Telegram) | ⚠️ The stored closes skip a trading day, so the five-day price includes an older close. | ⚠️ 저장된 종가가 거래일을 건너뛰고 있어 닷새 평균 가격에 더 이전 종가가 들어갔습니다. |
| `ibErr.ib-fill-after-cycle-end` (reworded) | This change would end the cycle while a fill dated on or after that day is booked in it, and those fills cannot be moved into the next cycle from here. Delete them first, make this change, then add them again. | 이 변경을 적용하면 사이클이 끝나는데, 그날 또는 그 이후 날짜의 체결 기록이 이 사이클에 남아 있고 여기서는 그 기록을 다음 사이클로 옮길 수 없습니다. 먼저 그 체결 기록을 삭제하고 이 변경을 적용한 다음, 다시 추가하세요. |
| `ibErr.ib-also-end-elsewhere` | The fills you added change the day this cycle ends. Nothing was saved. Book them on their own. | 추가한 체결 때문에 이 사이클이 끝나는 날이 바뀝니다. 아무것도 저장되지 않았습니다. 그 체결은 따로 기록하세요. |
| `ibErr.ib-rebook-ends-next-cycle` | Moving the later fills into the next cycle would end that cycle too, on {date}. Nothing was changed. Correct the fills in steps instead: delete the later fills, make this change, then add them again, oldest first. | 뒤의 체결을 다음 사이클로 옮기면 그 사이클도 {date}에 끝납니다. 아무것도 변경되지 않았습니다. 대신 단계별로 수정하세요. 뒤의 체결을 삭제하고 이 변경을 적용한 다음, 날짜순으로 다시 추가하세요. |
| `ibErr.ib-run-no-funds` | This run has run out of money for a new cycle, so the number of splits cannot be changed. Close it and start a new run. | 이 런은 새 사이클을 시작할 자금이 바닥나 분할 횟수를 바꿀 수 없습니다. 런을 종료하고 새 런을 시작하세요. |
| `poolChanged` | The pool is now ${pool}: it was changed in another tab or by another edit since this dialog opened. Your amount is kept. Check it and save again. | 이 창을 연 뒤 다른 탭이나 다른 수정으로 풀이 ${pool}(으)로 바뀌었습니다. 입력한 금액은 그대로 두었습니다. 확인한 뒤 다시 저장하세요. |
| `poolNothingChanged` | Nothing changed: no top-up and no change to the gaps or the cut-loss, so nothing was sent. | 변경된 내용이 없습니다: 추가 금액도, 간격이나 손절의 변경도 없어 아무것도 보내지 않았습니다. |
| `settingsUnchanged` | Nothing changed: no setting differs from the saved one, so nothing was sent. | 바뀐 설정이 없어 아무것도 보내지 않았습니다. |
