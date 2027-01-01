import type { TellSplit } from '../domain/split-pause-types'

/** Sends nothing yet: the messages of a split event are not built, so every row stays untold. */
export const tellSplitEvent: TellSplit = async () => {}
