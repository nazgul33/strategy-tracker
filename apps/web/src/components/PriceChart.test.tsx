// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { json } from '../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PriceChart } = await import('./PriceChart');
const { prevTradingDay } = await import('@st/calendar');

const d = React.createElement;

// The server's New York date (a Friday, after the fills below), never the machine's.
const TODAY = '2026-11-13';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
let historyUrls: string[] = [];

const BARS = [
  { tradeDate: '2026-11-04', close: '470500' }, // $47.05
  { tradeDate: '2026-11-05', close: '482500' }, // $48.25
  { tradeDate: '2026-11-06', close: '465000' }, // $46.50
];

// The url-only stub named in the design doc section 6: it is the only stub that
// must capture request URLs (historyUrls feeds the start= assertion), so it keeps
// a minimal file-local fetch and collapses just the Response boilerplate into the
// helper's json() builder.
function stubFetch(bars: { tradeDate: string; close: string }[], fills: unknown[] = [{ id: 1, runId: 1, side: 'buy', filledOn: '2026-11-05' }]) {
  historyUrls = [];
  globalThis.fetch = (async (url: unknown) => {
    const u = String(url);
    if (u.includes('/fills')) {
      return json(fills);
    }
    if (u.includes('/price-history')) {
      historyUrls.push(u);
      return json({ start: bars[0]?.tradeDate ?? null, bars });
    }
    return json([]);
  }) as unknown as typeof fetch;
}

async function flush() {
  // two chained fetches (fills → price-history) need a few microtask turns
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function byTestId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

describe('PriceChart', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
  });

  it('draws one polyline vertex per bar and shows the latest close below', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    const line = byTestId('priceChartLine');
    expect(line).not.toBeNull();
    expect(line!.getAttribute('points')!.trim().split(/\s+/)).toHaveLength(BARS.length);

    // chart window anchors on the first buy → start param is sent
    expect(historyUrls[0]).toContain('start=');
    // and it ends at the previous trading day → to param is sent
    expect(new URL(historyUrls[0], 'http://x').searchParams.get('to')).toBe(prevTradingDay(TODAY));

    const current = byTestId('priceChartCurrent');
    expect(current!.textContent).toContain('$46.50');
    expect(current!.textContent).toContain('2026-11-06');
  });

  it('labels the latest close as the last close', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byTestId('priceChartCurrent')!.textContent).toBe('Last close: $46.50 (2026-11-06)');
  });

  it('one bar draws a visible dot, not only a one-point line', async () => {
    stubFetch(BARS.slice(0, 1));
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    const dot = byTestId('priceChartDot');
    expect(dot).not.toBeNull();
    expect(dot!.tagName.toLowerCase()).toBe('circle');
    expect(Number(dot!.getAttribute('r'))).toBeGreaterThan(0);
  });

  it('several bars draw the line and no dot', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byTestId('priceChartDot')).toBeNull();
  });

  it('a run without fills sends the end of the window but no start', async () => {
    stubFetch(BARS, []);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    const q = new URL(historyUrls[0], 'http://x').searchParams;
    expect(q.has('start')).toBe(false);
    expect(q.get('to')).toBe(prevTradingDay(TODAY));
  });

  it('ends the window at the day before the server\'s today, not the browser\'s', async () => {
    stubFetch(BARS, []);
    const serverDay = '2026-11-17';
    await act(async () => root.render(d(PriceChart, { runId: 1, today: serverDay })));
    await flush();

    expect(new URL(historyUrls[0], 'http://x').searchParams.get('to')).toBe('2026-11-16');
  });

  it('hovering shows a tooltip with the nearest bar, leaving hides it', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byTestId('priceChartSvg')!;
    // happy-dom reports a zero-width rect, so any x clamps to the last bar
    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 320 }));
    });
    const tip = byTestId('priceChartTooltip');
    expect(tip).not.toBeNull();
    expect(tip!.textContent).toContain('2026-11-06');
    expect(tip!.textContent).toContain('$46.50');

    // React derives onMouseLeave from native mouseout; a raw "mouseleave"
    // event never reaches the delegated handler.
    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }));
    });
    expect(byTestId('priceChartTooltip')).toBeNull();
  });

  it('shows the empty hint when no bars were collected', async () => {
    stubFetch([]);
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byTestId('priceChartLine')).toBeNull();
    expect(byTestId('priceChartEmpty')!.textContent).toContain('No price history yet');
  });

  it('reports the latest close once per value and not again on a re-render with the same callback', async () => {
    stubFetch(BARS);
    const seen: (string | null)[] = [];
    const report = (c: string | null) => seen.push(c);

    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY, onLatestClose: report })));
    await flush();
    expect(seen).toEqual([null, '465000']);

    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY, onLatestClose: report })));
    await flush();
    expect(seen).toEqual([null, '465000']);
  });

  it('a new callback identity is told the current latest close once', async () => {
    stubFetch(BARS);
    const first: (string | null)[] = [];
    const second: (string | null)[] = [];

    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY, onLatestClose: (c: string | null) => first.push(c) })));
    await flush();
    await act(async () => root.render(d(PriceChart, { runId: 1, today: TODAY, onLatestClose: (c: string | null) => second.push(c) })));
    await flush();

    expect(first).toEqual([null, '465000']);
    expect(second).toEqual(['465000']);
  });
});

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});
