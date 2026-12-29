// The chart card keeps the drawn chart's height in every state, so what is below it does not move when it loads.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import { json } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPriceChart } = await import('./PriceChart');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrPriceChart height', () => {
  const realFetch = globalThis.fetch;
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (history: () => Promise<Response>) => {
    globalThis.fetch = (async (url: unknown) => (String(url).includes('/price-history') ? history() : json([]))) as unknown as typeof fetch;
    await act(async () => root.render(d(MrPriceChart, { runId: 1, today: '2026-11-13' })));
    await flush();
  };
  /** happy-dom does no layout: the reservation is the class of the one box around whatever the state draws. */
  const reserved = () => container.querySelector(':scope > [data-testid="priceChartBox"]')?.classList.contains('min-h-[12.25rem]') ?? false;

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

  it('while it loads, the drawn chart\'s height is reserved', async () => {
    await mount(() => new Promise<Response>(() => {}));
    expect(byId('priceChartSvg')).toBeNull();
    expect(reserved()).toBe(true);
  });

  it('drawn, empty and failed, the card is as high', async () => {
    await mount(async () => json({ start: '2026-11-05', bars: [{ tradeDate: '2026-11-05', close: '482500' }] }));
    expect(byId('priceChartSvg')).not.toBeNull();
    expect(reserved()).toBe(true);
    await act(async () => root.render(null));
    await mount(async () => json({ start: null, bars: [] }));
    expect(byId('priceChartEmpty')).not.toBeNull();
    expect(reserved()).toBe(true);
    await act(async () => root.render(null));
    await mount(async () => new Response('{"error":"internal"}', { status: 500 }));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(reserved()).toBe(true);
  });
});
