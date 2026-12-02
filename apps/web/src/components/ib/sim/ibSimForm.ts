// The simulation form's client checks, the server's range rules on the same New York today (apps/server/src/sim/ib-sim-run.ts: parseSimRange).
import { addDays, isTradingDay, nextTradingDay, prevTradingDay } from '@st/calendar';

import { nyDate } from '../../../format';

export const SIM_TICKER_RE = /^[A-Za-z0-9.-]{1,10}$/;
const SIM_REACH_DAYS = 730;
const DEFAULT_SPAN_DAYS = 365;

const realDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v;

/** The catalog key of the first range rule that fails, or null: 'ib.sim.invalidFrom' | 'ib.sim.invalidTo' | 'ib.sim.invalidRange'. */
export function simRangeError(from: string, to: string, today: string): string | null {
  if (!realDay(from) || from < addDays(today, -SIM_REACH_DAYS)) return 'ib.sim.invalidFrom';
  if (!realDay(to) || to > prevTradingDay(today)) return 'ib.sim.invalidTo';
  if (from > to || (isTradingDay(from) ? from : nextTradingDay(from)) > to) return 'ib.sim.invalidRange';
  return null;
}

export function simDefaults(today: string): { from: string; to: string } {
  return { from: addDays(today, -DEFAULT_SPAN_DAYS), to: prevTradingDay(today) };
}

/** New York's date now, the server's `today` for the range rules. */
export const simToday = (): string => nyDate(new Date().toISOString());
