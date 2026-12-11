export const INT32_MAX = 2_147_483_647

/** An integer the INT columns hold; anything wider would answer 500 at the database. */
export const isInt32 = (x: unknown): x is number => Number.isInteger(x) && Math.abs(x as number) <= INT32_MAX
