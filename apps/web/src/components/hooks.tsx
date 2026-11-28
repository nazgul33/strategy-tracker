// Tiny data + routing hooks (no external router/data libraries).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, getToken, setToken } from '../api';
import { loadDefaultCostText, peekDefaultCostText } from '../defaultcost';
import { errorText } from '../errortext';
import { useT } from '../i18n';

export interface AsyncData<T> {
  data: T | undefined;
  /** worded for the current language by `errorText`; undefined after a success */
  error: string | undefined;
  /** the caught value behind `error`; undefined after a success */
  failure: unknown;
  loading: boolean;
  /** re-fetch (silent: keeps previous data on screen) */
  reload: () => Promise<void>;
}

/** An expired or revoked session: drop the token and send the operator to the login page. */
export function handleUnauthorized(e: unknown): void {
  if (e instanceof ApiError && e.status === 401) {
    setToken(null);
    if (window.location.hash !== '#/login') window.location.hash = '#/login';
  }
}

export function useAsync<T>(fn: () => Promise<T>, deps: readonly unknown[]): AsyncData<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const t = useT();
  const [failed, setFailed] = useState(false);
  const [failure, setFailure] = useState<unknown>(undefined);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const load = useCallback(
    async (silent: boolean) => {
      if (!silent) setLoading(true);
      try {
        const value = await fnRef.current();
        setData(value);
        setFailed(false);
        setFailure(undefined);
      } catch (e) {
        handleUnauthorized(e);
        setFailed(true);
        setFailure(e);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const key = JSON.stringify(deps);
  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, key]);

  const reload = useCallback(() => load(true), [load]);
  return { data, error: failed ? errorText(failure, t) : undefined, failure, loading, reload };
}

/**
 * Cost percent text state, prefilled from the server default (fetched once per
 * page, see `defaultcost.ts`). A value the operator typed before the default
 * arrived is never overwritten. `loadFailed` is true when the default could not
 * be loaded, until the operator types a cost.
 */
export function useDefaultCostText(): [text: string, setText: (v: string) => void, loadFailed: boolean] {
  const [text, setText] = useState(() => peekDefaultCostText() ?? '');
  const [failed, setFailed] = useState(false);
  const touched = useRef(false);
  useEffect(() => {
    let live = true;
    loadDefaultCostText().then(
      (loaded) => {
        if (live && !touched.current) setText(loaded);
      },
      () => {
        if (live && !touched.current) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return [
    text,
    (v) => {
      touched.current = true;
      setFailed(false);
      setText(v);
    },
    failed,
  ];
}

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
  | { page: 'ibRuns' }
  | { page: 'ibRun'; id: number }
  | { page: 'settings' }
  | { page: 'login' }
  | { page: 'notFound'; hash: string };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  const cut = raw.indexOf('?');
  const path = cut < 0 ? raw : raw.slice(0, cut);
  const query = new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1));
  const parts = path.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return { page: 'dashboard' };
  switch (parts[0]) {
    case 'dashboard':
      return parts.length === 1 ? { page: 'dashboard' } : { page: 'notFound', hash };
    case 'runs':
      if (parts.length === 1) return { page: 'runs' };
      if (parts.length === 2) {
        const id = Number(parts[1]);
        if (Number.isInteger(id) && id > 0) {
          if (query.get('tab') !== 'notifications') return { page: 'run', id };
          const notice = query.get('notice') ?? '';
          return /^[1-9]\d*$/.test(notice)
            ? { page: 'run', id, tab: 'notifications', notice: Number(notice) }
            : { page: 'run', id, tab: 'notifications' };
        }
      }
      return { page: 'notFound', hash };
    case 'pending':
      return parts.length === 1 ? { page: 'pending' } : { page: 'notFound', hash };
    case 'vision-review':
      return parts.length === 1 ? { page: 'visionReview' } : { page: 'notFound', hash };
    case 'sim':
      if (parts.length === 1) return { page: 'sim' };
      if (parts.length === 2) {
        const id = Number(parts[1]);
        if (Number.isInteger(id) && id > 0) return { page: 'simRun', id };
      }
      return { page: 'notFound', hash };
    case 'vr':
      if (parts.length === 1) return { page: 'vrRuns' };
      if (parts.length === 2) {
        const id = Number(parts[1]);
        if (Number.isInteger(id) && id > 0) {
          return query.get('tab') === 'pending' ? { page: 'vrRun', id, tab: 'pending' } : { page: 'vrRun', id };
        }
      }
      return { page: 'notFound', hash };
    case 'ib':
      if (parts.length === 1) return { page: 'ibRuns' };
      if (parts.length === 2) {
        const id = Number(parts[1]);
        if (Number.isInteger(id) && id > 0) return { page: 'ibRun', id };
      }
      return { page: 'notFound', hash };
    case 'settings':
      return parts.length === 1 ? { page: 'settings' } : { page: 'notFound', hash };
    case 'login':
      return parts.length === 1 ? { page: 'login' } : { page: 'notFound', hash };
    default:
      return { page: 'notFound', hash };
  }
}

export function useHashRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return useMemo(() => parseHash(hash), [hash]);
}

/** hash of the page we should send the user to when their token dies */
export function requireAuth(route: Route): boolean {
  return route.page !== 'login' && getToken() === null;
}
