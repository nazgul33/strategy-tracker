# VR: The ladder after a split
Scope: what a split stop does to a VR run's orders: what goes out after an answer or a Resume, what keeps it back, and how one ladder, never two, goes out.
Read with: [method.md](method.md), [states.md](states.md), [telegram.md](telegram.md), [the split pause](../../shared/split-pause.md).
Main code: `apps/server/src/pipeline/vr-send-today.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/domain/orders-out.ts`

## A split stops the run, and the ladder goes out again
A split [pauses the run](../../shared/split-pause.md#pausing): the morning job neither rolls it nor sends for it until the owner answers or resumes, and the books are not changed by the pause. After the act `sendVrToday` answers about today, in this order:
1. Not active, or a split still open → `inactive`. No cycle → `nothing-due`.
2. A cycle step is due: the old ladder is never sent. Before 07:30, from the close on and on a closed day → `step-due`, and the next morning rolls. In between, the fill rule of step 3 keeps the step back until the next morning, with no mark; a pending split of the ticker or no close keeps it back too (`prices-pending`, `no-close`, marked); else the morning's step runs (`sent` when a cycle opened). The morning run keeps a due step back by itself too, so that a second run of that day does not undo the reply: with a fill of today on a day a split event of the run was closed, not by "no split", it sends nothing and opens no cycle (waiting screenshot fills are told by the hold message).
3. Mid-cycle, `sendVrLadderAgain`, at any hour, first the fill rule (`fillStop`): with [a fill of today, booked or waiting, or deleted fills](../../shared/split-resume.md#the-fills-of-the-day) nothing goes out, and the reply names the fills, the ratio and the voided rungs as he placed them (a fill from the split's day on takes nothing from them). After a "no split" of today it stops nothing: the old orders stand.
4. A pending split, or no close → `prices-pending`, `no-close`.
5. Else the cycle's message goes out again, beginning with `today-same` after a "no split".

Whatever keeps a mid-cycle ladder back, a send that records no copy or throws included (`failed`), sets `orders_wait` on the run's newest split event; a run with no event has nothing to mark and answers `nothing-due`, its old rungs standing. The morning job serves an active run in mid-cycle that has the mark on any event by steps 3 to 5. The mark is the claim: under the run lock it is cleared before the send and put back when nothing was recorded, and a caller that came with the mark and finds it gone neither sends nor marks (`already-out`), so one ladder goes out, whoever asks. A recorded cycle message or buy instruction clears it too.
- Code: `apps/server/src/pipeline/vr-send-today.ts` (`sendVrToday`), `apps/server/src/pipeline/vr-day.ts` (`sendVrLadderAgain`, `sendWaitingLadder`, `sendVrOrder`, `fillStop`, `ladderWaits`, `markLadderWaiting`), `apps/server/src/pipeline/vr-day-decide.ts` (`decide`, `splitClosedToday`), `apps/server/src/domain/orders-out.ts` (`ordersOutOf`)
- Tests: `apps/server/test/vr-split-rows.test.ts`, `apps/server/test/vr-send-today.test.ts`, `apps/server/test/vr-split-orders.test.ts`, `apps/server/test/vr-split-once.test.ts`, `apps/server/test/vr-split-fill-rule.test.ts`, `apps/server/test/vr-split-lock.test.ts`, `apps/server/test/orders-out.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## Known limits
- He answers, gets the ladder, pauses the run and resumes it the same day with a fill: the voided rungs of the reply are those from before the answer, as nothing records that the ladder went out (`docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`, section 5).
- A crash between taking the mark and recording the ladder (rare) loses that ladder: nothing is left to send it again. The run is active, so it gets no daily line, but `/orders` and the run page show the current ladder (same design, section 5).
- The same ladder can go out twice, in the same terms, when the morning job takes the mark inside the one or two reads between the recorder's step checking it and `sendVrToday` reading it (same design, section 5).
