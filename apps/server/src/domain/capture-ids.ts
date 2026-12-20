/** The distinct screenshots of some rows, in the order they first appear; a row with no screenshot (a broker row) has none. */
export const captureIdsOf = (rows: readonly { captureId: number | null }[]): number[] =>
  [...new Set(rows.flatMap((r) => (r.captureId === null ? [] : [r.captureId])))]
