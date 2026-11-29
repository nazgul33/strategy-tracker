// Tiny data + routing hooks (no external router/data libraries).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, getToken, setToken } from '../api';
import { loadDefaultCostText, peekDefaultCostText } from '../defaultcost';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { parseHash } from '../routes';
import type { PageRoute, Route } from '../routes';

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

export type { Route } from '../routes';
export { parseHash } from '../routes';

const DASHBOARD_HASH = '#/dashboard';
const DASHBOARD: PageRoute = { page: 'dashboard' };

/** An address that is not a page is replaced by the Dashboard's, adding no history entry. */
function settle(hash: string): string {
  if (parseHash(hash).page !== 'notFound') return hash;
  window.history.replaceState(null, '', DASHBOARD_HASH);
  return DASHBOARD_HASH;
}

export function useHashRoute(): PageRoute {
  const [hash, setHash] = useState(() => settle(window.location.hash));
  useEffect(() => {
    const onChange = () => setHash(settle(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return useMemo(() => {
    const route = parseHash(hash);
    return route.page === 'notFound' ? DASHBOARD : route;
  }, [hash]);
}

/** hash of the page we should send the user to when their token dies */
export function requireAuth(route: Route): boolean {
  return route.page !== 'login' && getToken() === null;
}
