// Hash addresses, strategy first: #/mr..., #/vr..., #/ib.... Anything that is not a page parses
// to `notFound`; `useHashRoute` sends that to the Dashboard.
export type SettingsSection = 'vision' | 'telegram' | 'market' | 'accounts';

const SETTINGS_SECTIONS: readonly string[] = ['vision', 'telegram', 'market', 'accounts'];

export type Route =
  | { page: 'dashboard' }
  | { page: 'runs' }
  | { page: 'run'; id: number; tab?: 'notifications' | 'pending'; notice?: number }
  | { page: 'pending' }
  | { page: 'visionReview'; strategy: 'mr' | 'vr' | 'ib' }
  | { page: 'sim' }
  | { page: 'simRun'; id: number }
  | { page: 'vrRuns' }
  | { page: 'vrRun'; id: number; tab?: 'pending' }
  | { page: 'vrPending' }
  | { page: 'ibRuns' }
  | { page: 'ibRun'; id: number; tab?: 'pending' }
  | { page: 'ibPending' }
  | { page: 'ibSim'; again?: number }
  | { page: 'ibSimRun'; id: number }
  | { page: 'unavailable'; strategy: 'vr' | 'ib'; section: 'sim' }
  | { page: 'settings'; section: SettingsSection }
  | { page: 'login' }
  | { page: 'notFound'; hash: string };

/** A route that is a page: what `useHashRoute` hands to the app. */
export type PageRoute = Exclude<Route, { page: 'notFound' }>;

type Unavailable = Extract<Route, { page: 'unavailable' }>;

const SECTIONS = new Map<string, 'pending' | 'visionReview' | Unavailable['section']>([
  ['pending', 'pending'],
  ['vision-review', 'visionReview'],
  ['sim', 'sim'],
]);

function splitHash(hash: string): { path: string; query: string } {
  const raw = hash.replace(/^#/, '');
  const cut = raw.indexOf('?');
  return cut < 0 ? { path: raw, query: '' } : { path: raw.slice(0, cut), query: raw.slice(cut) };
}

function positiveId(part: string | undefined): number | null {
  const id = Number(part);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function mrRoute(parts: string[], query: URLSearchParams, hash: string): Route {
  const notFound: Route = { page: 'notFound', hash };
  if (parts.length === 1) return { page: 'runs' };
  if (parts[1] === 'pending') return parts.length === 2 ? { page: 'pending' } : notFound;
  if (parts[1] === 'vision-review') return parts.length === 2 ? { page: 'visionReview', strategy: 'mr' } : notFound;
  if (parts[1] === 'sim') {
    if (parts.length === 2) return { page: 'sim' };
    const simId = parts.length === 3 ? positiveId(parts[2]) : null;
    return simId === null ? notFound : { page: 'simRun', id: simId };
  }
  const id = parts.length === 2 ? positiveId(parts[1]) : null;
  if (id === null) return notFound;
  if (query.get('tab') === 'pending') return { page: 'run', id, tab: 'pending' };
  if (query.get('tab') !== 'notifications') return { page: 'run', id };
  const notice = query.get('notice') ?? '';
  return /^[1-9]\d*$/.test(notice)
    ? { page: 'run', id, tab: 'notifications', notice: Number(notice) }
    : { page: 'run', id, tab: 'notifications' };
}

function ibSimRoute(parts: string[], query: URLSearchParams, hash: string): Route {
  if (parts.length === 2) {
    const again = positiveId(query.get('again') ?? undefined);
    return again === null ? { page: 'ibSim' } : { page: 'ibSim', again };
  }
  const id = parts.length === 3 ? positiveId(parts[2]) : null;
  return id === null ? { page: 'notFound', hash } : { page: 'ibSimRun', id };
}

function sectionRoute(strategy: 'vr' | 'ib', parts: string[], query: URLSearchParams, hash: string): Route {
  const notFound: Route = { page: 'notFound', hash };
  if (parts.length === 1) return strategy === 'vr' ? { page: 'vrRuns' } : { page: 'ibRuns' };
  if (strategy === 'ib' && parts[1] === 'sim') return ibSimRoute(parts, query, hash);
  const section = SECTIONS.get(parts[1] ?? '');
  if (section !== undefined) {
    if (parts.length !== 2) return notFound;
    if (section === 'pending') return strategy === 'vr' ? { page: 'vrPending' } : { page: 'ibPending' };
    if (section === 'visionReview') return { page: 'visionReview', strategy };
    return { page: 'unavailable', strategy, section };
  }
  const id = parts.length === 2 ? positiveId(parts[1]) : null;
  if (id === null) return notFound;
  const page = strategy === 'vr' ? 'vrRun' : 'ibRun';
  return query.get('tab') === 'pending' ? { page, id, tab: 'pending' } : { page, id };
}

function settingsRoute(parts: string[], hash: string): Route {
  if (parts.length === 1) return { page: 'settings', section: 'vision' };
  const section = parts[1]!;
  return parts.length === 2 && SETTINGS_SECTIONS.includes(section)
    ? { page: 'settings', section: section as SettingsSection }
    : { page: 'notFound', hash };
}

export function parseHash(hash: string): Route {
  const { path, query: queryText } = splitHash(hash);
  const query = new URLSearchParams(queryText.replace(/^\?/, ''));
  const parts = path.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return { page: 'dashboard' };
  switch (parts[0]) {
    case 'dashboard':
      return parts.length === 1 ? { page: 'dashboard' } : { page: 'notFound', hash };
    case 'mr':
      return mrRoute(parts, query, hash);
    case 'vr':
      return sectionRoute('vr', parts, query, hash);
    case 'ib':
      return sectionRoute('ib', parts, query, hash);
    case 'settings':
      return settingsRoute(parts, hash);
    case 'login':
      return parts.length === 1 ? { page: 'login' } : { page: 'notFound', hash };
    default:
      return { page: 'notFound', hash };
  }
}
