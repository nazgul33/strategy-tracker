// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { json } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { byId } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPriceChart } = await import('./PriceChart');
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

describe('MrPriceChart', () => {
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
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const line = byId('priceChartLine');
    expect(line).not.toBeNull();
    expect(line!.getAttribute('points')!.trim().split(/\s+/)).toHaveLength(BARS.length);

    // chart window anchors on the first buy → start param is sent
    expect(historyUrls[0]).toContain('start=');
    // and it ends at the previous trading day → to param is sent
    expect(new URL(historyUrls[0], 'http://x').searchParams.get('to')).toBe(prevTradingDay(TODAY));

    const current = byId('priceChartCurrent');
    expect(current!.textContent).toContain('$46.50');
    expect(current!.textContent).toContain('2026-11-06');
  });

  it('labels the latest close as the last close', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byId('priceChartCurrent')!.textContent).toBe('Last close: $46.50 (2026-11-06)');
  });

  it('one bar draws a visible dot, not only a one-point line', async () => {
    stubFetch(BARS.slice(0, 1));
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const dot = byId('priceChartDot');
    expect(dot).not.toBeNull();
    expect(dot!.tagName.toLowerCase()).toBe('span');
    for (const cls of ['h-1.5', 'w-1.5', 'rounded-full', 'bg-primary', '-translate-x-1/2', '-translate-y-1/2']) {
      expect(dot!.classList.contains(cls)).toBe(true);
    }
    expect(dot!.style.left).toBe('50.00%');
    expect(dot!.style.top).toBe('94.44%');
    expect(dot!.classList.contains('pointer-events-none')).toBe(true);
  });

  it('several bars draw the line and no dot', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byId('priceChartDot')).toBeNull();
  });

  it('a run without fills sends the end of the window but no start', async () => {
    stubFetch(BARS, []);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const q = new URL(historyUrls[0], 'http://x').searchParams;
    expect(q.has('start')).toBe(false);
    expect(q.get('to')).toBe(prevTradingDay(TODAY));
  });

  it('ends the window at the day before the server\'s today, not the browser\'s', async () => {
    stubFetch(BARS, []);
    const serverDay = '2026-11-17';
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: serverDay })));
    await flush();

    expect(new URL(historyUrls[0], 'http://x').searchParams.get('to')).toBe('2026-11-16');
  });

  it('hovering shows a tooltip with the nearest bar, leaving hides it', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byId('priceChartSvg')!;
    // happy-dom reports a zero-width rect, so any x clamps to the last bar
    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 320 }));
    });
    const tip = byId('priceChartTooltip');
    expect(tip).not.toBeNull();
    expect(tip!.textContent).toContain('2026-11-06');
    expect(tip!.textContent).toContain('$46.50');

    // React derives onMouseLeave from native mouseout; a raw "mouseleave"
    // event never reaches the delegated handler.
    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mouseout', { bubbles: true }));
    });
    expect(byId('priceChartTooltip')).toBeNull();
  });

  it('stretches the viewBox to the box so the hover lines up with the cursor', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byId('priceChartSvg')!.getAttribute('preserveAspectRatio')).toBe('none');
  });

  it('hovering the pixel of a bar highlights that bar, edges included', async () => {
    // 40 closes $46.00..$48.92 — enough bars that an unmapped pad offset picks the wrong bar at the edges.
    const many = Array.from({ length: 40 }, (_, i) => ({
      tradeDate: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
      close: String(460000 + i * 77),
    }));
    stubFetch(many);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byId('priceChartSvg')!;
    // happy-dom reports a zero-width rect; give it a realistic desktop box.
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1088, height: 176, right: 1088, bottom: 176, x: 0, y: 0, toJSON: () => [] });

    const last = many.length - 1;
    // Where the stretched box paints bar i's vertex (viewBox x is i-th of the plot area).
    const pixelOf = (i: number) => ((10 + (i * 620) / last) / 640) * 1088;

    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: pixelOf(0) }));
    });
    expect(byId('priceChartTooltip')!.textContent).toContain(many[0].tradeDate);

    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: pixelOf(last) }));
    });
    expect(byId('priceChartTooltip')!.textContent).toContain(many[last].tradeDate);
  });

  it('draws dotted price-level lines at nice steps within the closes', async () => {
    stubFetch(BARS); // $46.50..$48.25 → $0.50 step → levels 46.50, 47.00, 47.50, 48.00
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const grid = byId('priceChartGrid');
    expect(grid).not.toBeNull();
    const lines = [...grid!.querySelectorAll('line')];
    expect(lines).toHaveLength(4);
    // Every line spans the plot area; the lowest level ($46.50 = min) paints at the bottom (H - PAD).
    expect(lines.every((l) => l.getAttribute('x1') === '10' && l.getAttribute('x2') === '630')).toBe(true);
    expect(Number(lines[0].getAttribute('y1'))).toBeCloseTo(170, 0);
    // $48.00: PAD + (1 - (48 - 46.5) / 1.75) * 160 = 32.857... → "32.9"
    expect(Number(lines[3].getAttribute('y1'))).toBeCloseTo(10 + (1 - 1.5 / 1.75) * 160, 1);
  });

  it('labels each price-level line with its price at the right edge', async () => {
    stubFetch(BARS); // $46.50..$48.25 → $0.50 step → levels 46.50, 47.00, 47.50, 48.00
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const labels = [...document.querySelectorAll<HTMLElement>('[data-testid="priceChartGridLabel"]')];
    expect(labels.map((l) => l.textContent)).toEqual(['$46.50', '$47.00', '$47.50', '$48.00']);
    // each label sits on its line: the top is the line's viewBox y as a percent of the chart height
    expect(labels[0].style.top).toBe('94.44%');
    expect(labels[3].style.top).toBe('18.25%');
  });

  it('puts the price labels in a gutter right of the plot, off the line', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byId('priceChartSvg')!;
    const plot = svg.parentElement!;
    expect(plot.classList.contains('relative')).toBe(true);
    expect(plot.classList.contains('mr-14')).toBe(true);
    const labels = [...document.querySelectorAll<HTMLElement>('[data-testid="priceChartGridLabel"]')];
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.parentElement).toBe(plot);
      for (const cls of ['absolute', 'left-full', '-translate-y-1/2', 'whitespace-nowrap']) {
        expect(label.classList.contains(cls)).toBe(true);
      }
      expect(label.classList.contains('bg-card')).toBe(false);
      expect(label.classList.contains('pointer-events-none')).toBe(true);
    }
  });

  it('draws the hover dot on the hovered bar as a round HTML dot', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byId('priceChartSvg')!;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 180, right: 640, bottom: 180, x: 0, y: 0, toJSON: () => [] });
    expect(byId('priceChartHoverDot')).toBeNull();

    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 320 }));
    });
    const dot = byId('priceChartHoverDot')!;
    expect(dot.tagName.toLowerCase()).toBe('span');
    expect(dot.parentElement).toBe(svg.parentElement);
    expect(dot.classList.contains('rounded-full')).toBe(true);
    expect(dot.classList.contains('pointer-events-none')).toBe(true);
    // bar 1 of 3 is the highest close: mid plot, at the top pad
    expect(dot.style.left).toBe('50.00%');
    expect(dot.style.top).toBe('5.56%');
    expect(svg.querySelector('circle')).toBeNull();

    await act(async () => {
      svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 10 }));
    });
    expect(byId('priceChartHoverDot')!.style.left).toBe('1.56%');
    expect(byId('priceChartHoverDot')!.style.top).toBe('66.51%');
  });

  it('puts the tooltip below a high point and above a low one, right next to the dot', async () => {
    stubFetch(BARS);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    const svg = byId('priceChartSvg')!;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 180, right: 640, bottom: 180, x: 0, y: 0, toJSON: () => [] });
    const hoverAt = async (clientX: number) => {
      await act(async () => {
        svg.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX }));
      });
      const tip = byId('priceChartTooltip')!;
      const dot = byId('priceChartHoverDot')!;
      expect(tip.parentElement).toBe(svg.parentElement);
      expect(dot.parentElement).toBe(svg.parentElement);
      expect(tip.style.left).toBe(dot.style.left);
      expect(tip.style.top).toBe(dot.style.top);
      expect(tip.classList.contains('top-0')).toBe(false);
      for (const cls of ['pointer-events-none', 'absolute', 'z-10']) {
        expect(tip.classList.contains(cls)).toBe(true);
      }
      // the inline transform does all the offsetting: a translate class would add to it
      expect(tip.className).not.toContain('translate-');
      return tip;
    };
    // centred on the point, slid no further than the plot box's left edge and the label gutter's end
    const BELOW = '8px';
    const ABOVE = 'calc(-100% - 8px)';
    const shifted = (left: string, rest: string, offset: string) =>
      `translate(clamp(-${left}cqw, -50%, calc(${rest}cqw + 3.5rem - 100%)), ${offset})`;
    expect(svg.parentElement!.classList.contains('[container-type:inline-size]')).toBe(true);

    // bar 0 is in the lower half, so the tooltip goes above
    const first = await hoverAt(10);
    expect(first.style.left).toBe('1.56%');
    expect(first.style.transform).toBe(shifted('1.56', '98.44', ABOVE));

    // bar 1 is the highest close: upper half, so the tooltip goes below
    const high = await hoverAt(320);
    expect(high.style.top).toBe('5.56%');
    expect(high.style.transform).toBe(shifted('50.00', '50.00', BELOW));

    // bar 2 is the lowest close: lower half, so the tooltip goes above
    const low = await hoverAt(630);
    expect(low.style.top).toBe('94.44%');
    expect(low.style.transform).toBe(shifted('98.44', '1.56', ABOVE));
  });

  it('a flat range draws no price-level lines', async () => {
    stubFetch(BARS.slice(0, 1));
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byId('priceChartGrid')).toBeNull();
    expect(document.querySelectorAll('[data-testid="priceChartGridLabel"]')).toHaveLength(0);
  });

  it('shows the empty hint when no bars were collected', async () => {
    stubFetch([]);
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY })));
    await flush();

    expect(byId('priceChartLine')).toBeNull();
    expect(byId('priceChartEmpty')!.textContent).toContain('No price history yet');
  });

  it('reports the latest close once per value and not again on a re-render with the same callback', async () => {
    stubFetch(BARS);
    const seen: (string | null)[] = [];
    const report = (c: string | null) => seen.push(c);

    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY, onLatestClose: report })));
    await flush();
    expect(seen).toEqual([null, '465000']);

    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY, onLatestClose: report })));
    await flush();
    expect(seen).toEqual([null, '465000']);
  });

  it('a new callback identity is told the current latest close once', async () => {
    stubFetch(BARS);
    const first: (string | null)[] = [];
    const second: (string | null)[] = [];

    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY, onLatestClose: (c: string | null) => first.push(c) })));
    await flush();
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: TODAY, onLatestClose: (c: string | null) => second.push(c) })));
    await flush();

    expect(first).toEqual([null, '465000']);
    expect(second).toEqual(['465000']);
  });
});

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});
