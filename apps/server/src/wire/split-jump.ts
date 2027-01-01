import type { SplitPauseDeps, TellSplit } from '../domain/split-pause-types'
import type { DayDeps } from '../pipeline/day'

// Stubs: both do nothing until the price checks are built.

/** Stores the price of now for the ticker and stops the runs it shows a split for; `tell` goes to `openSplitEvents`. */
export async function testJumpNow(_deps: SplitPauseDeps, _ticker: string, _tell?: TellSplit): Promise<void> {}

/** The same for every ticker with a live run, or for those given; `tell` goes to `openSplitEvents`. */
export async function lookForJumps(_deps: DayDeps, _tickers?: readonly string[], _tell?: TellSplit): Promise<void> {}
