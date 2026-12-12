const DAYS_PAGE = 100

/**
 * The run's daily log rows (IbLogDto with `at`), newest id first, at most `limit`: read through GET /cycles, /cycles/:seq/days and /cycles/:seq/days/:date.
 * It stops reading once it has `limit` rows, in the order the routes list cycles and days, and sorts them by id afterwards: that is exact only while
 * log ids rise with trade dates, which every writer keeps; a story whose clock goes backwards (a row written for an older date after a newer one)
 * could get the wrong rows. The runs of the smoke and the demo seed are small, so pass a `limit` above their row count when in doubt.
 */
export async function ibRunLog(get: (path: string) => Promise<any>, runId: number, limit = 50): Promise<any[]> {
  const base = `/ib/runs/${runId}`
  const rows: any[] = []
  for (const cycle of await get(`${base}/cycles`)) {
    for (let offset = 0, total = 1; offset < total && rows.length < limit; offset += DAYS_PAGE) {
      const page = await get(`${base}/cycles/${cycle.seq}/days?offset=${offset}&limit=${DAYS_PAGE}`)
      total = page.total
      for (const day of page.days) {
        if (rows.length >= limit) break
        rows.push(...(await get(`${base}/cycles/${cycle.seq}/days/${day.date}`)).rows)
      }
    }
    if (rows.length >= limit) break
  }
  return rows.sort((a, b) => b.id - a.id).slice(0, limit)
}
