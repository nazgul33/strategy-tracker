# IB: Reverse, the settings check and the web fields
Scope: the settings check of the reverse values, `reverseFrom` (from the order day, now or next), the question in the settings modal and the fields on the web.
Read with: [Reverse](reverse.md), [Engine](engine.md), [Day log](day-log.md).
Main code: `apps/server/src/domain/ib/settings-check.ts`, `apps/server/src/http/routes/ib-settings.ts`, `apps/web/src/components/ib/IbSettingsModal.tsx`, `apps/web/src/components/ib/IbReverseChoice.tsx`

## The settings check
`POST /api/ib/runs/:id/settings/check` (`checkIbSettings`) takes the save's body, as the save does ([a body names only what changes](#a-settings-body-names-only-what-changes)); with no `costPpm` it replays the latest cycle at its own rate, as the save leaves it. It runs under the run lock and may freeze the next cycle as every read does; it writes nothing else. It answers 200 `{ flip: 'enters' | 'leaves' | null, deferrable, date, closeFixed, t, reverseDay, aboveTenths }`: whether the plan of `date` would be reverse, or no longer reverse, with the whole proposed save (the threshold, the price trigger, a fee rate and the other settings, replayed with the change the save would write and the latest cycle's proposed fee rate) against the plan as it is. The save writes nothing onto a latest cycle that has ended (`endedNow`, one that an accepted write ended before its end morning included), so for it `flip` is null.
- `date` is [the day the change would apply from](#the-day-a-reverse-change-applies-from): the order day, or the trading day after it when `closeFixed`. `t` and `reverseDay` are the proposed morning's of `date`; `aboveTenths` is the value that would apply, resolved.
- With `closeFixed` the order day's assumed fills and close are not known, so `date` is judged on the books as they stand: the proposal and the run as it is are both replayed for `date`, and `flip` is where the two differ. What needs that close is not seen: a price entry, and an exit from a reverse mode the run is already in.
- `flip` is null for a run that is not active and for a blocked plan (`planView` blocked: a pause, a hold, an expected split, a split block, a pending split, no funds, no close: `blockedNow`) and for an ended cycle (`endedNow`).
- `deferrable` is true only when `flip` is not null, `closeFixed` is false and the same proposal with the reverse-settings change dated the next trading day, the rest of the save as it is, gives no flip on the order day. It is false for a null flip and for a flip the reverse settings do not cause, such as a fee rate that tips stay condition 2 (the cash cannot buy one share at the last close).

Errors: 404 `not found` for no run; then 400 `invalid settings` or `invalid <field>` as the save answers it (`invalid reverseAboveTenths` included).
- Code: `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/domain/ib/settings-check.ts` (`checkIbSettings`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/entry.ts` (`endedNow`)
- Tests: `apps/server/test/ib-settings-check.test.ts`, `apps/server/test/http-ib-settings-reverse.test.ts`, `apps/server/test/http-ib-reverse-ended-cycle.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (The check and the question)

## The day a reverse change applies from
A change of the reverse settings is dated the order day while that day's close orders are not fixed, and the trading day after it once they are (`reverseDayFor`), whatever `reverseFrom` says. The close orders count as fixed when the day has its `close` part or its cancel mark (`closeFixedOf` over `dayStateOf`, read under the run lock of the save): a day with only the `limit` part and no mark is not fixed. No other setting is dated: it shapes whatever part is planned next. A stored part is not changed by either.
- Code: `apps/server/src/domain/ib/reverse-change.ts` (`reverseDayFor`), `apps/server/src/domain/ib/day-plan.ts` (`closeFixedOf`, `dayStateOf`), `apps/server/src/domain/ib/runs.ts` (`writeLocked`), `apps/server/src/domain/ib/settings-check.ts` (`checkIbSettings`)
- Tests: `apps/server/test/ib-settings-fixed-day.test.ts`, `apps/server/test/http-ib-settings-reverse.test.ts`

## `reverseFrom`: from the order day, now or next
`POST /api/ib/runs/:id/settings` takes an optional `reverseFrom`, checked before the body's settings:
- absent: the change is dated the order day and nothing is sent (204);
- `'next'`: the change is dated the trading day after the order day (204);
- `'now'`: the change is dated the order day and the answer is 200 `{ orders }`.

Once the order day's close orders are fixed, [every one of them dates the change the trading day after](#the-day-a-reverse-change-applies-from).

Every save, whatever `reverseFrom`, ends in [`afterWrite`](day-plan.md#what-a-write-of-the-owners-sends): orders already sent today stay, with the plain notice when they no longer match; a skipped day the save unblocks gets its first orders. Only `'now'` answers what it did.
- any other value: 400 `invalid reverseFrom`.

Errors in order: as the `POST /api/ib/runs/:id/settings` row of [the API](api.md#settings-and-the-reverse-threshold) lists them.

The choice is honoured only for an active run whose order-day plan is not blocked (`reverseChoiceApplies`). The save (`patchIbSettings` from the route, `updateIbSettings` for a whole-settings caller; both run `writeLocked`) takes the owner's choice (`IbReverseFrom`, from the route's `reverseFrom`) and judges it itself, under its own lock, from the run as it stood before the save (`reverseChoiceApplies` and `blockedNow`). A choice that is not honoured is read as absent: the change saves from the order day. It answers null for no run, otherwise `{ honoured, changeOn }`: `honoured` is false when the choice was read as absent, and `changeOn` is the day of the change row written, or null. The choice dates the two reverse settings only; the other fields of the save behave as ever.
- Code: `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/domain/ib/runs.ts` (`patchIbSettings`, `updateIbSettings`, `writeLocked`, `IbReverseFrom`, `IbSettingsSaved`), `apps/server/src/domain/ib/plan-blocked.ts` (`reverseChoiceApplies`, `blockedNow`), `apps/server/src/wire/ib-after-write.ts` (`afterWrite`)
- Tests: `apps/server/test/http-ib-settings-reverse.test.ts`, `apps/server/test/ib-reverse-save.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` (The owner's decisions, 4; Calls made after the builder check, 4 and 5)

## A settings body names only what changes
The settings form sends only the fields the owner changed; the two routes take every key as optional and merge the body over the stored run (`parseIbSettingsPatch`: the run's settings fill what the body leaves out, then every rule of `parseIbSettings` runs over the merged values). The save does it under the run lock (`patchIbSettings`), so a stale form never puts back a value another save has written: tab A raises the pool, stale tab B changes only the volatility, the pool stays. A body with no `costPpm` leaves the run's and the latest cycle's fee rate alone (`ibRunRepo.updateSettings` with `costPpm` undefined); the reverse keys are carried, and move a change row, only when the body has them. A body with none of the settings (the reverse keys and `costPpm` count) is 400 `invalid settings`, on the check and on the save. The modal posts nothing for an untouched form and says so (`settingsUnchanged`); `settingsBody` compares each parsed field with the stored one and the typed fee rate with the run's `costPpm`.
- Code: `apps/server/src/domain/ib/settings-parse.ts` (`parseIbSettingsPatch`, `parseIbSettings`), `apps/server/src/domain/ib/runs.ts` (`patchIbSettings`), `apps/server/src/db/repos-ib.ts` (`updateSettings`), `apps/web/src/components/ib/ibSettingsBody.ts` (`settingsBody`)
- Tests: `apps/server/test/http-ib-runs-update.test.ts`, `apps/server/test/ib-reverse-repo-cases-price.ts`, `apps/web/src/components/ib/ibSettingsBody.test.ts`, `apps/web/src/components/ib/IbSettingsModal.test.tsx`

## The question in the settings modal
The web modal (`apps/web/src/components/ib/IbSettingsModal.tsx`) calls the check before every save of an active run (none for an untouched form), with the body the save sends (only the changed fields), so a fee-rate change that tips a stay condition is asked about too. Each of the keys `reverseAboveTenths` and `reverseOnPrice` is sent only when its field differs from the stored value (`apps/web/src/components/ib/ibSettingsBody.ts`; an emptied threshold is sent as null). A paused or closed run saves in one request.

The modal asks only when `flip` is not null (`apps/web/src/components/ib/IbReverseChoice.tsx`). With the check's `closeFixed` it offers no choice of day: it adds `ib.reverseFixedDay` ("Today's orders went out, so the change applies from {date}.") and has Save, which saves without `reverseFrom`, and Cancel. Else:
- "Enter reverse mode now" (or "Leave reverse mode now"): `reverseFrom: 'now'`;
- "Start from the next trading day": `'next'`, shown only when the check's `deferrable` is true (a missing field reads as false);
- Cancel: nothing is saved.

The modal words a flip by `deferrable` and by its own body, with no field of its own on the check. `deferrable: true` with a body that does not carry `reverseOnPrice` is the owner's question about the threshold alone (`ib.reverseChoice.enters` / `leaves`, with {value}). `false` or absent, or a body that carries the box, says that the new settings as a whole cause the flip (`ib.reverseChoice.entersSettings` / `leavesSettings`: a flip caused by the checkbox, the fee rate or several settings together). After a save the modal says `ib.settingsSavedDiffer` ("Settings saved.", that the sent orders no longer match and stay, and from when the settings apply; in the warning tone) when the answer's `orders` is `differ`; else `ib.settingsSaved`, followed by `ib.assumed.resultSent` when it is `sent`.
- Code: `apps/web/src/components/ib/IbSettingsModal.tsx` (`IbSettingsModal`), `apps/web/src/components/ib/IbReverseChoice.tsx` (`reverseChoiceWording`, `IbReverseChoice`), `apps/web/src/components/ib/ibSettingsBody.ts` (`settingsBody`), `apps/web/src/api.ib.ts` (`checkSettings`, `saveSettings`)
- Tests: `apps/web/src/components/ib/IbReverseChoice.test.tsx`, `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`, `apps/web/src/components/ib/IbSettingsModalReverseMore.test.tsx`, `apps/web/src/components/ib/ibSettingsBody.test.ts`
- Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md` (3. The wording of a flip)

## The fields on the web
The threshold field is on the create form, the settings modal and the simulator's form: one field component, `ReverseAboveField` (empty means N − 1, shown as its placeholder), with `apps/web/src/components/ib/reverseText.ts` for the input text, the range check and the tenths (a number of up to three digits with at most one decimal). The modal also checks a changed value against the current cycle's splits (`cycleSplits`: `ib.invalidReverseAboveCycle`), and names a stored value that the new split count cannot hold (`ib.invalidReverseAboveSplits`). The price-trigger checkbox ("Also enter reverse mode when the last close falls below average × (1 − accepted volatility range)", `ib.reverseOnPriceLabel`) is on the same three, one component, `ReverseOnPriceField`. The create form and the simulator's form get both through `IbSettingsFields`.
- Code: `apps/web/src/components/ib/ReverseAboveField.tsx` (`ReverseAboveField`), `apps/web/src/components/ib/ReverseOnPriceField.tsx` (`ReverseOnPriceField`), `apps/web/src/components/ib/reverseText.ts` (`parseReverseText`, `reverseInputText`, `reverseFitsSplits`), `apps/web/src/components/ib/IbSettingsFields.tsx` (`IbSettingsFields`), `apps/web/src/components/ib/IbSettingsModal.tsx` (`cycleSplits`)
- Tests: `apps/web/src/components/ib/IbSettingsModalReverse.test.tsx`, `apps/web/src/components/ib/IbSettingsModalReverseMore.test.tsx`, `apps/web/src/components/ib/reverseText.test.ts`, `apps/web/src/components/ib/IbCreateForm.test.tsx`
