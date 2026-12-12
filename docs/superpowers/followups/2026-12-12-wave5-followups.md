# Wave 5 (the agent docs split and compaction): followups

Built on `integrate/wave5`. No spec or plan: the wave split the over-long and over-full topic files of `docs/agentic_dev/` into smaller topics, compacted their text, and fixed the links, `Read with:` lines and `Main code:` lines that the moves left behind. No behavior changed.
Agent docs: [the root index](../../agentic_dev/README.md), [the IB index](../../agentic_dev/strategies/ib/README.md), [the IB web components](../../agentic_dev/strategies/ib/web-index.md), [the shared design record](../../agentic_dev/shared/design-record.md).

## Known limits

- The checker resolves anchors only in `AGENTS.md` and `docs/agentic_dev/`, not in the links from `docs/superpowers/` into the tree. A split moves sections, so the design record held two stale anchors (`splits.md#known-limits` and `telegram-days.md#known-limits`), fixed at the end of the wave by a one-off script. The reviewer's recommendation: extend the checker (`scripts/agentic-docs-check.ts`, with `scripts/agentic-docs-md.ts` and `scripts/agentic-docs-repo.ts`) to resolve every `agentic_dev/...#anchor` link inside `docs/superpowers/`.
- Moving a section to a new topic did not always drop its files from the old topic's `Main code:` line, and the checker does not look for a `Main code:` path the topic no longer mentions. The wave dropped the ones it found; a move should drop the files from the old line in the same change, and a check for it is the same kind of extension as the one above.

## Deferred

- Three topics are at 90% of their cap and are compacted the next time a change touches each one: `docs/agentic_dev/shared/split-calendar.md` (23,022 of 25,600 bytes), `docs/agentic_dev/strategies/ib/api.md` (22,931) and `docs/agentic_dev/strategies/mr/states.md` (22,922).
