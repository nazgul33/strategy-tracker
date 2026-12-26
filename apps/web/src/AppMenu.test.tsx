// The two-row menu and the "not available yet" page of the app shell.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from './testing/fetchStub';
import { flush } from './testing/flush';
import { SUMMARY_ROUTE } from './testing/visionReview';
import { VR_APP_ROUTES } from './testing/vr';
import { IB_APP_ROUTES } from './testing/ib';
import { RUN, runDetailRoutes } from './testing/runDetail';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { App } = await import('./App');
const { DisplayZoneProvider } = await import('./displayZone');
const { setToken } = await import('./api');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const EMPTY_GROUP = { totalCents: 0, incomplete: false, olderClose: false, runs: [] };
const EMPTY_DASH = {
  today: '2026-11-29',
  closeDate: null,
  groups: [{ strategy: 'mean-reversion', ...EMPTY_GROUP }, { strategy: 'value-rebalancing', ...EMPTY_GROUP }],
};

const links = (selector: string) => [...document.querySelectorAll(`${selector} a`)];
const hrefs = (selector: string) => links(selector).map((a) => a.getAttribute('href'));
const labels = (selector: string) => links(selector).map((a) => a.textContent);
const current = (selector: string) => links(selector).filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent);

const TOP = '[data-testid="topnav"]';
const SUB = '[data-testid="subnav"]';

describe('App menu', () => {
  let container: HTMLDivElement | undefined;
  let root: ReturnType<typeof createRoot> | undefined;

  async function open(hash: string) {
    window.location.hash = hash;
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    const mounted = createRoot(container);
    root = mounted;
    await act(async () => mounted.render(d(DisplayZoneProvider, null, d(App))));
    await flush();
  }

  beforeEach(() => {
    root = undefined;
    container = undefined;
    installFetchStub([
      SUMMARY_ROUTE,
      { url: '/api/dashboard', json: EMPTY_DASH },
      { url: '/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/vision-reviews', json: { entries: [] } },
      { url: '/api/mr/pending/view', json: { today: '2026-11-29', runs: [] } },
      { url: '/api/mr/sim/3', status: 404, json: { error: 'not-found' } },
      { url: '/api/ib/sims/12', status: 404, json: { error: 'not-found' } },
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', hasVisionApiKey: false, barTickers: [], digestLang: 'en', defaultCostPpm: 3_000 } },
      ...VR_APP_ROUTES,
      ...IB_APP_ROUTES,
      ...runDetailRoutes(() => RUN),
    ]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
  });

  it('the top row is Dashboard, MR, VR, IB, Settings and Dashboard has no second row', async () => {
    await open('#/dashboard');
    expect(hrefs(TOP)).toEqual(['#/dashboard', '#/mr', '#/vr', '#/ib', '#/settings']);
    expect(labels(TOP)).toEqual(['Dashboard', 'MR', 'VR', 'IB', 'Settings']);
    expect(current(TOP)).toEqual(['Dashboard']);
    expect(document.querySelector(SUB)).toBeNull();
  });

  it('a strategy shows Runs, Pending, Vision review, Sim under it', async () => {
    for (const strategy of ['mr', 'vr', 'ib']) {
      await open(`#/${strategy}`);
      expect(hrefs(SUB)).toEqual([`#/${strategy}`, `#/${strategy}/pending`, `#/${strategy}/vision-review`, `#/${strategy}/sim`]);
      expect(labels(SUB)).toEqual(['Runs', 'Pending', 'Vision review', 'Sim']);
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it('the two rows have names of their own', async () => {
    await open('#/vr');
    expect(document.querySelector(TOP)!.getAttribute('aria-label')).toBe('Strategy Tracker');
    expect(document.querySelector(SUB)!.getAttribute('aria-label')).toBe('VR');
  });

  it('the active top item keeps its bg-muted class', async () => {
    await open('#/vr');
    const active = links(TOP).find((a) => a.getAttribute('href') === '#/vr')!;
    const other = links(TOP).find((a) => a.getAttribute('href') === '#/mr')!;
    expect(active.classList.contains('bg-muted')).toBe(true);
    expect(other.classList.contains('bg-muted')).toBe(false);
  });

  it('highlights: a run page -> Runs, a simulation -> Sim, a section -> itself', async () => {
    const cases: Array<[string, string, string]> = [
      ['#/mr', 'MR', 'Runs'],
      ['#/mr/1', 'MR', 'Runs'],
      ['#/mr/sim', 'MR', 'Sim'],
      ['#/mr/sim/3', 'MR', 'Sim'],
      ['#/mr/pending', 'MR', 'Pending'],
      ['#/mr/vision-review', 'MR', 'Vision review'],
      ['#/vr/1?tab=pending', 'VR', 'Runs'],
      ['#/vr/pending', 'VR', 'Pending'],
      ['#/vr/vision-review', 'VR', 'Vision review'],
      ['#/ib/1', 'IB', 'Runs'],
      ['#/ib/1?tab=pending', 'IB', 'Runs'],
      ['#/ib/pending', 'IB', 'Pending'],
      ['#/ib/vision-review', 'IB', 'Vision review'],
      ['#/ib/sim', 'IB', 'Sim'],
      ['#/ib/sim?again=12', 'IB', 'Sim'],
      ['#/ib/sim/12', 'IB', 'Sim'],
    ];
    for (const [hash, top, sub] of cases) {
      await open(hash);
      expect({ hash, top: current(TOP), sub: current(SUB) }).toEqual({ hash, top: [top], sub: [sub] });
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it('a missing screen says so under the right menu item', async () => {
    const cases: Array<[string, string, string]> = [
      ['#/vr/sim', 'VR', 'Sim'],
    ];
    for (const [hash, strategy, screen] of cases) {
      await open(hash);
      const page = document.querySelector('[data-testid="notAvailable"]')!;
      expect({ hash, heading: page.querySelector('h1')?.textContent }).toEqual({ hash, heading: screen });
      expect({ hash, text: page.textContent }).toEqual({ hash, text: expect.stringContaining(`${screen} is not available for ${strategy} yet.`) });
      expect({ hash, top: current(TOP), sub: current(SUB) }).toEqual({ hash, top: [strategy], sub: [screen] });
      expect(page.querySelector('button')).toBeNull();
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it('Settings and an address that is not a page (the Dashboard) have no second row', async () => {
    await open('#/settings');
    expect(current(TOP)).toEqual(['Settings']);
    expect(document.querySelector(SUB)).toBeNull();
    act(() => root?.unmount());
    container?.remove();

    await open('#/nonsense');
    expect(window.location.hash).toBe('#/dashboard');
    expect(document.querySelector('[data-testid="dashboard-page"]')).not.toBeNull();
    expect(document.querySelector(SUB)).toBeNull();
    expect(current(TOP)).toEqual(['Dashboard']);
  });

  it('every Settings section keeps Settings on top and has no second row of the app menu', async () => {
    for (const section of ['vision', 'telegram', 'market', 'accounts']) {
      await open(`#/settings/${section}`);
      expect({ section, top: current(TOP), sub: document.querySelector(SUB) }).toEqual({ section, top: ['Settings'], sub: null });
      act(() => root?.unmount());
      container?.remove();
    }
  });

  it('#/vr/pending opens the VR pending page with VR and Pending highlighted', async () => {
    await open('#/vr/pending');
    expect(document.querySelector('h1')?.textContent).toBe('Pending');
    expect(current(TOP)).toEqual(['VR']);
    expect(current(SUB)).toEqual(['Pending']);
  });

  it('#/ib/sim opens the simulation page, not the "not available yet" page', async () => {
    await open('#/ib/sim');
    expect(document.querySelector('[data-testid="notAvailable"]')).toBeNull();
    expect(document.querySelector('[data-testid="ib-sim-page"] h1')?.textContent).toBe('Infinite Buying simulation');
    expect(current(TOP)).toEqual(['IB']);
    expect(current(SUB)).toEqual(['Sim']);
  });

  it('#/ib/pending opens the IB pending page with IB and Pending highlighted', async () => {
    await open('#/ib/pending');
    expect(document.querySelector('[data-testid="notAvailable"]')).toBeNull();
    expect(document.querySelector('[data-testid="ib-pending-page"] h1')?.textContent).toBe('Pending');
    expect(document.body.textContent).toContain('Nothing is waiting: no day on assumed fills and no screenshot fill to confirm.');
    expect(current(TOP)).toEqual(['IB']);
    expect(current(SUB)).toEqual(['Pending']);
  });

  it('#/ib/1?tab=pending opens the IB run page on its Pending tab', async () => {
    await open('#/ib/1?tab=pending');
    expect(document.querySelector('[data-testid="ib-run-page"]')?.getAttribute('data-run-id')).toBe('1');
    expect(document.querySelector('[data-testid="ibPendingPanel"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="ibFillsPanel"]')).toBeNull();
  });

  it('the top bar has the time zone selector and its picker opens outside the header', async () => {
    await open('#/dashboard');
    const select = document.querySelector('header [data-testid="zoneSelect"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'pick');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.querySelector('[role=dialog]')).not.toBeNull();
    expect(document.querySelector('header [role=dialog]')).toBeNull();
  });

  it('the MR runs list is titled MR runs', async () => {
    await open('#/mr');
    expect(document.querySelector('h1')?.textContent).toBe('MR runs');
  });
});
