// What a press leaves on the pending review (spec D14, D21, D26): the answers per run, the lines a refused day names, the days whose ticks
// stay, the groups a second press after an IB ask may send, and what it did not write (decision 18). Pure: no React, no I/O.
import { NOTHING_KEY, tickId, type TickId } from './pendingTicks';
import type { DayResultWire, IbAskWire, PressResultWire, RefusedKeyWire, ViewGroupWire } from './pendingViewTypes';

/** A run's press: its answer (`failure`: the words of a later press of the same confirm step whose request failed), or the words of the request's failure. */
export type RunAnswer = (PressResultWire & { failure?: string }) | { error: string };
export const isFailure = (answer: RunAnswer): answer is { error: string } => 'error' in answer;

const groupId = (g: ViewGroupWire): string => `${g.runId}:${g.key}`;

/** The version of every group shown, by run and group key: what the owner saw at the confirm step. */
export const versionsOf = (groups: readonly ViewGroupWire[]): Map<string, string> => new Map(groups.map((g) => [groupId(g), g.version]));

/** A refused key on the box it belongs to, with the version its group was pressed at. */
export interface RefusedLine { id: TickId; group: string; version: string; refusal: RefusedKeyWire }
export interface Held {
  /** `${runId}:${day}` of every day the last press refused: their ticks stay through a re-read (D14). */
  days: ReadonlySet<string>;
  lines: readonly RefusedLine[];
}
export const NOTHING_HELD: Held = { days: new Set(), lines: [] };

const holds = (g: ViewGroupWire, key: string): boolean =>
  key === NOTHING_KEY ? g.assumed !== null : g.lines.some((l) => l.left?.key === key || l.right?.key === key);

/**
 * What the refused days of `answers` leave: their days, and each refused key on its box in the groups that were pressed (a refused "Nothing
 * filled", key `N`, on that day's own box). `before`: what an earlier press of the same confirm step left.
 */
export function heldBy(answers: ReadonlyMap<number, RunAnswer>, pressed: readonly ViewGroupWire[], before: Held = NOTHING_HELD): Held {
  const days = new Set(before.days);
  const lines = [...before.lines];
  for (const [runId, answer] of answers) {
    if (isFailure(answer)) continue;
    for (const day of answer.days) {
      if (day.status !== 'refused') continue;
      days.add(`${runId}:${day.day}`);
      const groups = pressed.filter((g) => g.runId === runId && g.day === day.day);
      for (const refusal of day.refused) {
        const g = groups.find((group) => holds(group, refusal.key));
        if (g !== undefined) lines.push({ id: tickId(g, refusal.key), group: groupId(g), version: g.version, refusal });
      }
    }
  }
  return { days, lines };
}

/** The refusals to show, by tick id: those of a group that still reads as it was pressed. A group read differently since has lost its reason. */
export function refusedShown(held: Held, shown: readonly ViewGroupWire[]): Map<TickId, RefusedKeyWire> {
  const versions = versionsOf(shown);
  return new Map(held.lines.filter((line) => versions.get(line.group) === line.version).map((line) => [line.id, line.refusal]));
}

/** The question each run's press stopped on. */
export const asksOf = (answers: ReadonlyMap<number, RunAnswer>): { runId: number; ask: IbAskWire }[] =>
  [...answers].flatMap(([runId, answer]) => (isFailure(answer) || answer.ask === null ? [] : [{ runId, ask: answer.ask }]));

/**
 * The groups a second press may send after an ask on `day`: that run's groups of the asking day and of later days, each only while it reads as
 * the confirm step showed it (`seen`, from `versionsOf`). A group that reads differently opened again with New and Updates, and those ticks
 * are never sent before the owner has seen them; earlier days were written or refused by the first press.
 */
export function groupsAfterAsk(shown: readonly ViewGroupWire[], seen: ReadonlyMap<string, string>, runId: number, day: string): ViewGroupWire[] {
  return shown.filter((g) => g.runId === runId && g.day >= day && seen.get(groupId(g)) === g.version);
}

/** A run's two answers as one: the days of the later press replace the same days of the earlier one. A failure after an answer is kept under that answer's days; a failure with nothing before it stands alone. */
export function mergeAnswers(before: RunAnswer | undefined, after: RunAnswer): RunAnswer {
  if (before === undefined || isFailure(before)) return after;
  if (isFailure(after)) return { ...before, failure: after.error };
  const days = new Map(before.days.map((d) => [d.day, d]));
  for (const d of after.days) days.set(d.day, d);
  const { failure: _earlier, ...kept } = before;
  return { ...kept, ...after, days: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)) };
}

/** How a run's question ended with no second press: the owner cancelled it, it could not be asked (`error`: why), or its day read differently by then. */
export type AskEnd = { how: 'cancelled' } | { how: 'failed'; error: string } | { how: 'changed' };

/**
 * A run a press did not write whole: the words of its failed request, its days that are not done, or both. `askDay`: the day its open question
 * stopped on; `askEnd`: how that question ended, null when nothing says.
 */
export interface UnwrittenRun { runId: number; failure: string | null; days: DayResultWire[]; askDay: string | null; askEnd: AskEnd | null }

/**
 * What the answers left unwritten: the runs with a failed request or a day that is not done, in their order, and how many days were done.
 * A question the owner cancelled (`ends`, by run) is his own choice: its day and the days not run behind it are left out (decision 18).
 */
export function unwritten(answers: ReadonlyMap<number, RunAnswer>, ends: ReadonlyMap<number, AskEnd> = new Map()): { runs: UnwrittenRun[]; done: number } {
  const runs: UnwrittenRun[] = [];
  let done = 0;
  for (const [runId, answer] of answers) {
    if (isFailure(answer)) {
      runs.push({ runId, failure: answer.error, days: [], askDay: null, askEnd: null });
      continue;
    }
    const askDay = answer.ask?.day ?? null;
    const askEnd = askDay === null ? null : (ends.get(runId) ?? null);
    const cancelled = (day: DayResultWire): boolean => askDay !== null && askEnd?.how === 'cancelled' && day.status === 'not-run' && day.day >= askDay;
    const days = answer.days.filter((day) => day.status !== 'done' && !cancelled(day));
    done += answer.days.filter((day) => day.status === 'done').length;
    const failure = answer.failure ?? null;
    if (days.length > 0 || failure !== null) runs.push({ runId, failure, days, askDay, askEnd });
  }
  return { runs, done };
}
