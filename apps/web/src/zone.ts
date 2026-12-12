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

/** A valid zone name in its canonical form (`asia/seoul` → `Asia/Seoul`), `utc` or `ny` for those two; null when it is no zone. */
export function canonicalZone(name: string): DisplayZone | null {
  if (!isZone(name)) return null;
  const canonical = new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
  if (canonical === 'UTC' || canonical === 'Etc/UTC') return 'utc';
  return canonical === NY_ZONE ? 'ny' : canonical;
}

/** A stored setting → a display zone; anything that is none of the four kinds is `utc`. */
export function parseZone(stored: string | null): DisplayZone {
  if (stored === null) return 'utc';
  if (stored === 'utc' || stored === 'local' || stored === 'ny') return stored;
  return canonicalZone(stored) ?? 'utc';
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

/** A zone's short name at `at`: `CET`, `EST`, or `GMT+9` where the browser has no letters for it. */
export function zoneCode(timeZone: string, at: Date): string {
  const short = (locale: string) =>
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const british = short('en-GB');
  return british.startsWith('GMT') ? short('en-US') : british;
}

/** What the zone selector shows for a setting; zone codes and IANA names are not translated. */
export function zoneLabel(
  zone: DisplayZone,
  t: (key: string) => string,
  local: string = localZone(),
  at: Date = new Date(),
): string {
  if (zone === 'utc') return 'UTC';
  if (zone === 'local') return `${t('zone.local')} · ${zoneCode(local, at)}`;
  if (zone === 'ny') return t('zone.ny');
  return zone;
}

/** The IANA zones the browser lists, without `UTC` (the selector's first choice); none where it cannot list them. */
export function zoneNames(intl: { supportedValuesOf?: (key: 'timeZone') => string[] } = Intl): string[] {
  return intl.supportedValuesOf ? intl.supportedValuesOf('timeZone').filter((name) => name !== 'UTC') : [];
}

const words = (text: string) => text.toLowerCase().replace(/[_/]/g, ' ');

/** The names that contain `query` (case-blind, `_` and `/` read as spaces); with none, a query that is itself a zone. */
export function searchZones(names: string[], query: string): string[] {
  const wanted = words(query.trim());
  const found = names.filter((name) => words(name).includes(wanted));
  if (found.length > 0) return found;
  const typed = canonicalZone(query.trim());
  return typed === null ? [] : [typed];
}
