# Display time zone (UTC sessions, the zone selector, ET on event times): followups

Built on `feat/display-timezone`. Spec: [the design](../specs/2026-12-12-display-timezone-design.md); plan: [the plan](../plans/2026-12-12-display-timezone.md).
Agent docs: [Stored timestamps](../../agentic_dev/shared/timestamps.md), [The display time zone](../../agentic_dev/shared/web-shell.md#the-display-time-zone).

## Known limits

- The Local zone is read once per choice (`localZone`), so a change of the browser's time zone shows after a reload ([web-shell.md](../../agentic_dev/shared/web-shell.md#known-limits)).
- The settle clocks, the split calendar's "Last read" and the IB sent clocks are New York event times written with ET; by the spec they do not follow the selector.
- A `nyDate` date carries no ET: it is a New York calendar day, not a moment.

## Deferred

- The `localStorage` reads and writes of `st-zone` are unguarded, the same as `st-lang` and `st-theme`.
- `setZone` does not validate its argument: every caller passes a valid value.
- The session-utc error test does not assert the error object (`apps/server/test/session-utc.test.ts`).
- A sent text repeats ET on each time it names.
