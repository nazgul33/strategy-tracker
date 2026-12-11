import { todayIso } from '../format';

const DAY_MS = 86_400_000;

/** A `YYYY-MM-DD` the server could send as its New York date, `daysAgo` days before the machine's date (so never equal to it). */
export function serverToday(daysAgo = 40): string {
  return todayIso(new Date(Date.now() - daysAgo * DAY_MS));
}
