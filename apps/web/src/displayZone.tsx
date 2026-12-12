import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { isoDateTime } from './format';
import { canonicalZone, parseZone, timeZoneOf, ZONE_KEY } from './zone';
import type { DisplayZone } from './zone';

interface DisplayZoneValue {
  zone: DisplayZone;
  setZone: (zone: DisplayZone) => void;
  timeZone: string;
}

const DisplayZoneContext = createContext<DisplayZoneValue>({
  zone: 'utc',
  setZone: () => undefined,
  timeZone: 'UTC',
});

export function useDisplayZone(): DisplayZoneValue {
  return useContext(DisplayZoneContext);
}

const FIXED = ['utc', 'local', 'ny'];

/** Holds this browser's display zone; persisted in localStorage (`st-zone`); a chosen name is stored in its canonical form. */
export function DisplayZoneProvider({ children }: { children: ReactNode }) {
  const [zone, setStored] = useState<DisplayZone>(() =>
    parseZone(typeof localStorage !== 'undefined' ? localStorage.getItem(ZONE_KEY) : null),
  );
  useEffect(() => {
    localStorage.setItem(ZONE_KEY, zone);
  }, [zone]);
  const setZone = useCallback((next: DisplayZone) => {
    setStored(FIXED.includes(next) ? next : (canonicalZone(next) ?? next));
  }, []);
  const value = useMemo(() => ({ zone, setZone, timeZone: timeZoneOf(zone) }), [zone, setZone]);
  return <DisplayZoneContext.Provider value={value}>{children}</DisplayZoneContext.Provider>;
}

/** The formatter of a stored timestamp in the display zone: `YYYY-MM-DD HH:MM`, `—` for nothing. */
export function useStamp(): (iso: string | null | undefined) => string {
  const { timeZone } = useDisplayZone();
  return useCallback((iso) => isoDateTime(iso, timeZone), [timeZone]);
}
