/**
 * Plumbing of the Confirm checked story (e2e-confirm-checked*.ts): the press bodies are built by the web's own tick model, from a view answer as
 * the server sent it over HTTP (every price already a myriadth string through `jsonBig`), so that a body the page would send meets the server's checks.
 */
import { openingTicks, pressBodies, setBox, tickId } from '../apps/web/src/components/pending/pendingTicks'
import type { PressBodyWire, ViewGroupWire } from '../apps/web/src/components/pending/pendingViewTypes'

export type { PressBodyWire, ViewGroupWire }

/** A box the owner ticks by hand after the page opened with New and Updates ticked: the group by its day and side, then the box's key. */
export interface HandTick { day: string; side: 'buy' | 'sell' | null; key: string }

/**
 * The press bodies the web would send for `groups`: the opening ticks (New and Updates), then each hand tick through `setBox` (so that the links
 * between boxes hold, a correction's right box going with its left), then `pressBodies`. One body per run, in ascending run id.
 */
export function webBodies(groups: readonly ViewGroupWire[], hand: readonly HandTick[] = []): { runId: number; body: PressBodyWire }[] {
  let on = openingTicks(groups)
  for (const h of hand) {
    const g = groups.find((x) => x.day === h.day && x.side === h.side)
    if (g === undefined) throw new Error(`E2E FAILED: no group ${h.day} ${h.side} to tick ${h.key} in`)
    on = setBox(groups, on, tickId(g, h.key), true)
  }
  return pressBodies(groups, on, new Map(), new Set())
}

export interface DayAnswer { day: string; groups: string[]; status: string; booked: number; deleted: number; cleared: number; applied: number; settled: number; refused: { key: string; error: string; by?: string }[]; error?: string }

/** True when `actual` has every key of `expected` with an equal value (compared as JSON, so a nested value must match whole); other keys are not looked at. */
export const has = (actual: unknown, expected: Record<string, unknown>): boolean =>
  typeof actual === 'object' && actual !== null && Object.entries(expected).every(([k, v]) => JSON.stringify((actual as Record<string, unknown>)[k]) === JSON.stringify(v))
