/** The display zone setting of this browser: where stored timestamps are shown. */
export const ZONE_KEY = 'st-zone';
export const NY_ZONE = 'America/New_York';

/** `utc`, `local` (the browser's own zone), `ny`, or an IANA zone name. */
export type DisplayZone = string;

/** True when `Intl.DateTimeFormat` accepts `name` as a `timeZone`. */
export function isZone(name: string): boolean {
  if (!name) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** A stored setting → a display zone; anything that is none of the four kinds is `utc`. */
export function parseZone(stored: string | null): DisplayZone {
  if (stored === null) return 'utc';
  if (stored === 'utc' || stored === 'local' || stored === 'ny') return stored;
  return isZone(stored) ? stored : 'utc';
}

/** The browser's own time zone name; `UTC` when it gives none. */
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** A display zone → the name `Intl.DateTimeFormat` takes as `timeZone`. */
export function timeZoneOf(zone: DisplayZone, local: string = localZone()): string {
  if (zone === 'utc') return 'UTC';
  if (zone === 'local') return local;
  if (zone === 'ny') return NY_ZONE;
  return zone;
}
