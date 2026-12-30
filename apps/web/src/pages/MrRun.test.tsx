// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { RUN, buttonByText, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';
import type { Post } from '../testing/runDetail';
import { installScrollShim, restoreScrollShim } from '../testing/scrollShim';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunPage } = await import('./MrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let calls: FetchCalls;
let posts: Post[] = [];
let runBody: Record<string, unknown> = RUN;

function stubFetch() {
  runBody = RUN;
  calls = installFetchStub(runDetailRoutes(() => runBody));
}

const { flush, type, openEditModal } = runDetailHelpers({
  act,
  calls: () => calls,
  onPosts: (mirrored) => (posts = mirrored),
});

describe('MrRunPage edit-run modal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    stubFetch();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(MrRunPage, { id: 1 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('renders the price chart and no standalone gap pane', () => {
    expect(document.querySelector('[data-testid="priceChartLine"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Save gaps');
  });

  it('sends pool top-up (absolute) and gap ppm together on Save', async () => {
    await openEditModal();
    await type('poolTopupInput', '500');
    await type('gapBuyInput', '3');
    await act(async () => {
      buttonByText('Save').click();
    });
    await flush();

    const pool = posts.find((p) => p.url.includes('/pool'));
    const gaps = posts.find((p) => p.url.includes('/gaps'));
    expect(pool!.body.amountCents).toBe(150_000); // 1000 + 500 USD
    expect(pool!.body.fromPoolCents).toBe(100_000); // the pool the dialog opened with
    expect(gaps!.body).toEqual({ buyGapPpm: 30_000, sellGapPpm: 10_000, cutLossPpm: 35_000 });
  });

  it('disables Save on malformed gap text', async () => {
    await openEditModal();
    await type('gapBuyInput', 'abc');
    expect(buttonByText('Save').disabled).toBe(true);
  });
});

describe('MrRunPage cut-loss', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (run: Record<string, unknown>) => {
    stubFetch();
    runBody = run;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(MrRunPage, { id: 1 })));
    await flush();
  };

  const statValue = (label: string): string | null => {
    const el = Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && e.textContent === label);
    return el?.parentElement?.textContent?.replace(label, '') ?? null;
  };

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the cut-loss percent beside the gaps, and the run cost as a percent in the header', async () => {
    await mount(RUN);
    expect(statValue('Cut loss')).toBe('3.5%');
    expect(container.textContent).toContain('0.300%');
  });

  it('shows the default marker when cut-loss is 0', async () => {
    await mount({ ...RUN, cutLossPpm: 0 });
    expect(statValue('Cut loss')).toBe('default');
  });

  it('feeds the chart close and held buckets into the modal underwater warning', async () => {
    // Latest chart close is 48.25. Held at 50.00, 3.0% => trigger 48.50 >= 48.25.
    await mount({
      ...RUN,
      cutLossPpm: 0,
      state: {
        ...RUN.state,
        buckets: [
          { index: 0, state: 'held', shares: 10, buyPrice: '500000', buyFeeCents: 0, filledOn: '2026-11-02' },
          { index: 1, state: 'held', shares: 10, buyPrice: '400000', buyFeeCents: 0, filledOn: '2026-11-03' },
        ],
      },
    });
    await openEditModal();
    await type('cutLossInput', '3');
    const w = document.querySelector('[data-testid="cutLossWarning"]');
    expect(w).not.toBeNull();
    expect(w!.textContent).toContain('1 held bucket');
    expect(w!.textContent).toContain('$48.25');
  });
});

describe('MrRunPage tab bar and fold cards', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  /** The elements scrolled to, in order. */
  let scrolls: Element[];
  let spy: { mockRestore: () => void };

  const render = async (props: Partial<Parameters<typeof MrRunPage>[0]> = {}) => {
    await act(async () => root.render(d(MrRunPage, { id: 1, ...props })));
    await flush();
  };
  const click = async (name: string) => {
    await act(async () => buttonByText(name).click());
    await flush();
  };
  const tabBar = () => document.querySelector<HTMLElement>('[data-testid="mrTabBar"]')!;
  /** happy-dom does no layout, so where the bar sits is told to it. */
  const barAt = (top: number) => {
    tabBar().getBoundingClientRect = () => ({ top }) as DOMRect;
  };

  beforeEach(() => {
    stubFetch();
    installScrollShim();
    scrolls = [];
    spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolls.push(this);
    });
    document.documentElement.style.setProperty('--topbar-h', '93px');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    spy.mockRestore();
    restoreScrollShim();
    document.documentElement.style.removeProperty('--topbar-h');
    localStorage.removeItem('st-mr-fold');
    window.location.hash = '';
  });

  it('a folded chart still hands the latest close to the Edit run dialog', async () => {
    localStorage.setItem('st-mr-fold', '{"chart":true}');
    const held = { index: 0, state: 'held', shares: 10, buyPrice: '500000', buyFeeCents: 0, filledOn: '2026-11-02' };
    runBody = { ...RUN, cutLossPpm: 0, state: { ...RUN.state, buckets: [held] } };
    await render();
    const chart = document.querySelector('[data-testid="priceChartSvg"]')!;
    expect(chart.closest('[hidden]')).not.toBeNull();
    await openEditModal();
    await type('cutLossInput', '3');
    expect(document.querySelector('[data-testid="cutLossWarning"]')!.textContent).toContain('$48.25');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="mrFold-chart"]')!.click());
    expect(chart.closest('[hidden]')).toBeNull();
    expect(document.querySelector('[data-testid="priceChartSvg"]')).toBe(chart);
  });

  it('opening with tab=fills scrolls to the tab bar; opening with no tab does not', async () => {
    await render();
    expect(scrolls).toEqual([]);
    await act(async () => root.render(null));
    await render({ tab: 'fills' });
    // What is scrolled to marks the bar's natural place: the bar itself is stuck to the top once it gets there.
    const mark = tabBar().previousElementSibling as HTMLElement;
    expect(scrolls).toEqual([mark]);
    expect(mark.style.getPropertyValue('scroll-margin-top')).toContain('--topbar-h');
  });

  it('a tab click while the bar is not stuck does not scroll; while it is stuck it does', async () => {
    await render();
    barAt(400);
    await click('History');
    expect(scrolls).toHaveLength(0);
    barAt(93);
    await click('Fills');
    expect(scrolls).toHaveLength(1);
    await click('Fills'); // the tab already shown
    expect(scrolls).toHaveLength(2);
  });

  it('a tab the address changes to from outside scrolls to the bar once; a click, a notice or a re-read adds none', async () => {
    await render();
    barAt(400);
    await render({ tab: 'history' });
    expect(scrolls).toHaveLength(1);
    await render({ tab: 'history', highlightNoticeId: 3 });
    await click('History');
    expect(scrolls).toHaveLength(1);
    // A click writes the address, and the page's props follow it.
    await click('Fills');
    await render({ tab: 'fills' });
    expect(scrolls).toHaveLength(1);
    barAt(93);
    await click('History');
    await render({ tab: 'history' });
    expect(scrolls).toHaveLength(2);
  });

  it('the panel is given room below only while the address names a tab', async () => {
    const room = () => document.querySelector('[data-testid="mrTabPanel"]')!.className.includes('min-h-[calc(100vh');
    await render();
    expect(room()).toBe(false);
    const panel = document.querySelector('[data-testid="mrTabPanel"]')!.firstElementChild;
    await render({ tab: 'orders' });
    expect(room()).toBe(true);
    // Only the class changes: the panel is not remounted.
    expect(document.querySelector('[data-testid="mrTabPanel"]')!.firstElementChild).toBe(panel);
  });

  it('a control focused in the panel is scrolled to below the stuck bars', async () => {
    await render();
    const panel = document.querySelector('[data-testid="mrTabPanel"]')!;
    expect(panel.className).toContain('[&_:is(a,button,input,select)]:scroll-mt-[calc(var(--topbar-h,0px)+6rem)]');
  });

  it('a dialog closed by the address change hands focus back before the page scrolls', async () => {
    await render();
    const opener = buttonByText('Upload screenshot');
    opener.focus();
    await click('Upload screenshot');
    const order: string[] = [];
    opener.focus = () => void order.push('focus'); // a real focus() scrolls its button into view
    spy.mockRestore();
    spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(() => void order.push('scroll'));
    await render({ tab: 'history' });
    expect(order).toEqual(['focus', 'scroll']);
  });
});
