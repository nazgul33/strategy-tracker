// Hash addresses, strategy first: #/mr..., #/vr..., #/ib.... The flat addresses of the first
// release (#/runs, #/pending, ...) belonged to mean reversion; `redirectFor` maps them over.
export type Route =
  | { page: 'dashboard' }
  | { page: 'runs' }
  | { page: 'run'; id: number; tab?: 'notifications'; notice?: number }
  | { page: 'pending' }
  | { page: 'visionReview' }
  | { page: 'sim' }
  | { page: 'simRun'; id: number }
  | { page: 'vrRuns' }
  | { page: 'vrRun'; id: number; tab?: 'pending' }
  | { page: 'vrPending' }
  | { page: 'ibRuns' }
  | { page: 'ibRun'; id: number }
  | { page: 'unavailable'; strategy: 'vr' | 'ib'; section: 'pending' | 'visionReview' | 'sim' }
  | { page: 'settings' }
  | { page: 'login' }
  | { page: 'notFound'; hash: string };

type Unavailable = Extract<Route, { page: 'unavailable' }>;

const SECTIONS = new Map<string, Unavailable['section']>([
  ['pending', 'pending'],
  ['vision-review', 'visionReview'],
  ['sim', 'sim'],
]);

const OLD_PREFIXES = ['runs', 'pending', 'vision-review', 'sim'] as const;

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
  if (parts[1] === 'vision-review') return parts.length === 2 ? { page: 'visionReview' } : notFound;
  if (parts[1] === 'sim') {
    if (parts.length === 2) return { page: 'sim' };
    const simId = parts.length === 3 ? positiveId(parts[2]) : null;
    return simId === null ? notFound : { page: 'simRun', id: simId };
  }
  const id = parts.length === 2 ? positiveId(parts[1]) : null;
  if (id === null) return notFound;
  if (query.get('tab') !== 'notifications') return { page: 'run', id };
  const notice = query.get('notice') ?? '';
  return /^[1-9]\d*$/.test(notice)
    ? { page: 'run', id, tab: 'notifications', notice: Number(notice) }
    : { page: 'run', id, tab: 'notifications' };
}

function sectionRoute(strategy: 'vr' | 'ib', parts: string[], query: URLSearchParams, hash: string): Route {
  const notFound: Route = { page: 'notFound', hash };
  if (parts.length === 1) return strategy === 'vr' ? { page: 'vrRuns' } : { page: 'ibRuns' };
  const section = SECTIONS.get(parts[1] ?? '');
  if (section !== undefined) {
    if (parts.length !== 2) return notFound;
    return strategy === 'vr' && section === 'pending' ? { page: 'vrPending' } : { page: 'unavailable', strategy, section };
  }
  const id = parts.length === 2 ? positiveId(parts[1]) : null;
  if (id === null) return notFound;
  if (strategy === 'ib') return { page: 'ibRun', id };
  return query.get('tab') === 'pending' ? { page: 'vrRun', id, tab: 'pending' } : { page: 'vrRun', id };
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
      return parts.length === 1 ? { page: 'settings' } : { page: 'notFound', hash };
    case 'login':
      return parts.length === 1 ? { page: 'login' } : { page: 'notFound', hash };
    default:
      return { page: 'notFound', hash };
  }
}

/** The new address for an old one, query kept; null when the hash is not an old address. */
export function redirectFor(hash: string): string | null {
  const { path, query } = splitHash(hash);
  const parts = path.split('/').filter((p) => p.length > 0);
  const first = parts[0];
  if (!OLD_PREFIXES.some((p) => p === first)) return null;
  const target = first === 'runs' ? parts.slice(1) : parts;
  return `#/${['mr', ...target].join('/')}${query}`;
}
