import { describe } from 'bun:test'

/** `describe` when `TEST_DATABASE_URL` is set, else `describe.skip`: a DB suite skips itself without a database. */
export const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip
