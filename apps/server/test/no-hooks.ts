import type { SplitHooks } from '../src/wire/run-resume'

/** Split hooks that look at nothing and send nothing, for a case that is not about either. */
export const noHooks: SplitHooks = { look: async () => {}, sendToday: async () => ({ kind: 'none', why: 'inactive' }) }
