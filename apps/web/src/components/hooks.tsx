// Tiny data + routing hooks (no external router/data libraries).
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, getToken } from '../api';
import { expireSession } from '../api.session';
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
  /** re-fetch (silent: keeps previous data on screen); resolves once this read, or a newer one that overtook it, has ended */
  reload: () => Promise<void>;
}

/** A 401 answer: drop the token and go to the login page. The shared request code already does this; this covers an error that did not come from it. */
export function handleUnauthorized(e: unknown): void {
  if (e instanceof ApiError && e.status === 401) expireSession();
}

export function useAsync<T>(fn: () => Promise<T>, deps: readonly unknown[]): AsyncData<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const t = useT();
  const [failed, setFailed] = useState(false);
  const [failure, setFailure] = useState<unknown>(undefined);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const latest = useRef(0);
  // The newest call's promise. An overtaken call resolves with it, so that whoever awaits a read never goes on with older data.
  const newest = useRef<Promise<void>>(Promise.resolve());

  // Only the latest call (a dependency change or a reload) may touch the state; an older or post-unmount outcome is dropped.
  const load = useCallback((silent: boolean): Promise<void> => {
    const mine = ++latest.current;
    const read = async (): Promise<void> => {
      if (!silent) setLoading(true);
      try {
        const value = await fnRef.current();
        if (mine !== latest.current) return newest.current;
        setData(value);
        setFailed(false);
        setFailure(undefined);
      } catch (e) {
        if (mine !== latest.current) return newest.current;
        handleUnauthorized(e);
        setFailed(true);
        setFailure(e);
      }
      setLoading(false);
    };
    newest.current = read();
    return newest.current;
  }, []);

  const key = JSON.stringify(deps);
  useEffect(() => {
    void load(false);
    return () => {
      latest.current += 1;
      newest.current = Promise.resolve();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, key]);

  const reload = useCallback(() => load(true), [load]);
  return { data, error: failed ? errorText(failure, t) : undefined, failure, loading, reload };
}

/**
 * The one order of a run page after anything that changed, or may have changed, its run: `reread` reads the run (`reload`) and only
 * then raises `bannerKey`, which an MR or VR page keys its split banner on, so the banner is never mounted over the run as it was.
 * `rereading` is true until then: what the page shows may have been done, and its split banner and cards say only what stays true.
 * `reload` resolves for a failed read too: the banner then reads its own view again, under the page's error.
 */
export function useRereadRun(reload: () => Promise<void>): { bannerKey: number; rereading: boolean; reread: () => Promise<void> } {
  const [bannerKey, setBannerKey] = useState(0);
  const [rereading, setRereading] = useState(false);
  const reread = useCallback(async () => {
    setRereading(true);
    await reload();
    setRereading(false);
    setBannerKey((k) => k + 1);
  }, [reload]);
  return { bannerKey, rereading, reread };
}

/**
 * A ref that is true while the component is mounted. When a subtree is deleted, React 18 runs a parent's effect cleanups
 * before its children's, so a child that reports on unmount (the upload popup's `onClose`) finds its host already marked
 * as gone and the host can skip re-reading a page that is going away.
 */
export function useMounted(): { readonly current: boolean } {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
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

/**
 * Calls `bump` when the window gains focus or the document turns visible, at most once per `minGapMs` (a switch back to the tab fires
 * both events). Only the latest `bump` is called, and nothing is called after the component unmounts.
 */
export function useRefreshOnFocus(bump: () => void, minGapMs = 30_000): void {
  const bumpRef = useRef(bump);
  bumpRef.current = bump;
  useEffect(() => {
    let last: number | null = null;
    const fire = () => {
      const now = Date.now();
      if (last !== null && now - last < minGapMs) return;
      last = now;
      bumpRef.current();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fire();
    };
    window.addEventListener('focus', fire);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', fire);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [minGapMs]);
}

export type { Route } from '../routes';
export { parseHash } from '../routes';

const DASHBOARD_HASH = '#/dashboard';
const DASHBOARD: PageRoute = { page: 'dashboard' };

/** The page of an address; an address that is not a page is replaced by the Dashboard's, adding no history entry. */
function settle(hash: string): PageRoute {
  const route = parseHash(hash);
  if (route.page !== 'notFound') return route;
  window.history.replaceState(null, '', DASHBOARD_HASH);
  return DASHBOARD;
}

export function useHashRoute(): PageRoute {
  const [route, setRoute] = useState(() => settle(window.location.hash));
  useEffect(() => {
    let shown = window.location.hash;
    const onChange = () => {
      if (window.location.hash === shown) return;
      setRoute(settle(window.location.hash));
      shown = window.location.hash;
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

/** Replaces the address without a history entry and tells `useHashRoute` (it dispatches `hashchange`). */
export function replaceHash(hash: string): void {
  if (window.location.hash === hash) return;
  window.history.replaceState(null, '', hash);
  // replaceState fires no event of its own.
  window.dispatchEvent(new Event('hashchange'));
}

/** hash of the page we should send the user to when their token dies */
export function requireAuth(route: Route): boolean {
  return route.page !== 'login' && getToken() === null;
}
