// Compile-time pins of `planView`'s required inputs. Nothing here runs: `bun run typecheck` (`tsc -b`) is what checks them.
import type { planView } from '../src/domain/ib/view'

type PlanInput = Parameters<typeof planView>[0]

export function _planViewPins(v: typeof planView, i: PlanInput) {
  const { splitBlock: _b, ...noBlock } = i
  // @ts-expect-error splitBlock is required
  v(noBlock)
  const { splitMismatches: _m, ...noMismatches } = i
  // @ts-expect-error splitMismatches is required
  v(noMismatches)
  const { expectedSplit: _e, ...noExpected } = i
  // @ts-expect-error expectedSplit is required
  v(noExpected)
}
