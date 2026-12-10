# Shared: The split calendar's refusal and the owner's answer
Scope: the job's refusal of an answer that lacks most of the listed entries, and its known limit.
Read with: [Split calendar](split-calendar.md#the-calendar-job).
Main code: `apps/server/src/pipeline/split-calendar.ts`

## A read that lacks most of the listed entries is refused
Before it applies an answer, the job counts the stored rows of the source dated from New York's today on that the last answers listed (`missed` 0, `listedKeys`). When they number ten or more (`MASS_MISS_FROM`) and the answer lacks more than half of them, the read is `failed`, with one `[split-calendar] read refused` log line naming the two counts: a list that dropped most of its rows at once failed, it did not postpone them. Nothing is applied and no read time is stored. Fewer than ten such rows are read as they are, so a quiet calendar that really drops every row still counts its misses.
- Code: `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`, `MASS_MISS_FROM`), `apps/server/src/db/repos-split-calendar.ts` (`listedKeys`)
- Tests: `apps/server/test/split-calendar-mass-miss.test.ts`

## Known limits
- A refused mass-miss read repeats until fewer than ten listed rows are dated from today on, or half or fewer are lacking; meanwhile no entry is learned or turns gone (ruling 17, [Where the build departs from the design](../../superpowers/followups/2026-12-01-split-calendar-followups.md#where-the-build-departs-from-the-design)).
