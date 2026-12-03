// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { BarReadyDto } from '../../../api.pricebars';
import type { IbSimBody } from '../../../api.ib.sim.types';
import { vrDialogHelpers } from '../../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../../../api.call');
const { IbSimPrepare } = await import('./IbSimPrepare');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const BODY = {
  ticker: 'LABU', from: '2025-01-02', to: '2025-12-31', splits: 40, poolCents: 1_000_000, volatilityPpm: 150_000, takeProfitPpm: 150_000,
  takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
  compounding: false, costPpm: 700,
} as IbSimBody;
const NEEDED: BarReadyDto = { bars30m: 'needed', bars1h: 'needed', held: false };

interface Pending<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
function pending<T>(): Pending<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

/** Stub APIs whose requests wait on the test: `next(name)` answers the oldest unanswered request of that name. */
function stubs() {
  const log: string[] = [];
  const queue: Record<string, Pending<unknown>[]> = { collect30m: [], collect1h: [], daily: [], run: [] };
  const ask = <T,>(name: string, entry: string): Promise<T> => {
    log.push(entry);
    const p = pending<T>();
    queue[name]!.push(p as Pending<unknown>);
    return p.promise;
  };
  const answer = async (name: string, how: 'resolve' | 'reject', value: unknown) => {
    const p = queue[name]!.shift();
    if (!p) throw new Error(`no request waits: ${name}`);
    p[how](value);
    await h.flush();
  };
  return {
    log,
    bars: { collect: (ticker: string, size: '30m' | '1h') => ask<{ ok: true; count: number }>(size === '30m' ? 'collect30m' : 'collect1h', `collect ${ticker} ${size}`) },
    sims: {
      dailyPrices: (b: { ticker: string; from: string; to: string }) => ask<{ ok: true; count: number }>('daily', `daily ${b.ticker} ${b.from} ${b.to}`),
      run: (b: IbSimBody) => ask<{ id: number }>('run', `run ${b.ticker}`),
    },
    ok: (name: string, value: unknown) => answer(name, 'resolve', value),
    fail: (name: string, err: unknown) => answer(name, 'reject', err),
  };
}

describe('IbSimPrepare', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let done: number[];
  let closes: (Promise<unknown> | null)[];

  const mount = async (s: ReturnType<typeof stubs>, ready: BarReadyDto = NEEDED) => {
    await act(async () =>
      root.render(d(IbSimPrepare, { body: BODY, ready, onDone: (id: number) => done.push(id), onClose: (r: Promise<unknown> | null) => closes.push(r), bars: s.bars, sims: s.sims })),
    );
    await h.flush();
  };
  const line = (step: string) => document.querySelector(`[data-testid="ibSimStep-${step}"]`) as HTMLElement;
  const state = (step: string) => line(step).getAttribute('data-state');
  const dialog = () => document.querySelector('[role="dialog"]')!.textContent!;

  beforeEach(() => {
    done = [];
    closes = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('both candle steps needed: the four lines run in order, the counts show, and onDone gets the id', async () => {
    const s = stubs();
    await mount(s);
    expect(dialog()).toContain('Getting LABU ready');
    expect(dialog()).toContain('This ticker has no stored candles yet. It is fetched once and then kept up to date.');
    expect(line('30m').textContent).toContain('30-minute candles, last 60 days');
    expect(line('1h').textContent).toContain('1-hour candles, about 3 years');
    expect(line('daily').textContent).toContain('Daily prices');
    expect(line('sim').textContent).toContain('Running the simulation');
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['running', 'wait', 'wait', 'wait']);
    expect(line('30m').textContent).toContain('working…');
    expect(s.log).toEqual(['collect LABU 30m']);
    expect(h.findButton('Cancel')).toBeDefined();

    await s.ok('collect30m', { ok: true, count: 2311 });
    expect(line('30m').textContent).toContain('2,311 stored');
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'running', 'wait', 'wait']);
    await s.ok('collect1h', { ok: true, count: 1_040 });
    expect(line('1h').textContent).toContain('1,040 stored');
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'done', 'running', 'wait']);
    await s.ok('daily', { ok: true, count: 300 });
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'done', 'done', 'running']);
    expect(done).toEqual([]);
    await s.ok('run', { id: 12 });
    expect(done).toEqual([12]);
    expect(s.log).toEqual(['collect LABU 30m', 'collect LABU 1h', 'daily LABU 2025-01-02 2025-12-31', 'run LABU']);
  });

  it('a step that ready says is done shows "already stored" and is not requested', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'needed', held: false });
    expect(dialog()).toContain("Some of this ticker's candles are not stored yet. They are fetched once and then kept up to date.");
    expect(line('30m').textContent).toContain('already stored');
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'running', 'wait', 'wait']);
    expect(s.log).toEqual(['collect LABU 1h']);
  });

  it('starts at the daily prices when both candle steps are done', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: false });
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'done', 'running', 'wait']);
    expect(s.log).toEqual(['daily LABU 2025-01-02 2025-12-31']);
  });

  it('a provider failure on the 1-hour step turns that line red with its reason, Close in the footer, and Try again resumes at that step', async () => {
    const s = stubs();
    await mount(s);
    await s.ok('collect30m', { ok: true, count: 2311 });
    await s.fail('collect1h', new ApiError(502, 'try-again'));
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'failed', 'wait', 'wait']);
    expect(line('1h').textContent).toContain('The request did not go through. Try again.');
    expect(line('1h').querySelector('.text-destructive, .text-red-600')).not.toBeNull();
    expect(h.findButton('Close')).toBeDefined();
    expect(h.findButton('Cancel')).toBeUndefined();
    expect(s.log).toEqual(['collect LABU 30m', 'collect LABU 1h']);

    await h.click('Try again');
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'running', 'wait', 'wait']);
    expect(line('1h').textContent).not.toContain('The request did not go through');
    expect(s.log).toEqual(['collect LABU 30m', 'collect LABU 1h', 'collect LABU 1h']);
    expect(h.findButton('Cancel')).toBeDefined();
    await s.ok('collect1h', { ok: true, count: 5 });
    await s.ok('daily', { ok: true, count: 5 });
    await s.ok('run', { id: 3 });
    expect(done).toEqual([3]);
  });

  it('a provider that cannot be reached is worded on the line', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: false });
    await s.fail('daily', new ApiError(502, 'market-data:http'));
    expect(line('daily').textContent).toContain('The price provider could not be reached. Try again.');
    expect(h.findButton('Try again')).toBeDefined();
  });

  for (const [code, text] of [
    ['unknown-symbol', 'The price provider does not know this symbol.'],
    ['no-candles', 'The price provider has no intraday candles for this ticker.'],
    ['ticker-held', 'This ticker\'s candles are stopped. Decide on the Settings page ("Needs your decision").'],
  ] as const) {
    it(`${code} shows its reason with no Try again`, async () => {
      const s = stubs();
      await mount(s);
      await s.fail('collect30m', new ApiError(code === 'ticker-held' ? 409 : 404, code));
      expect(state('30m')).toBe('failed');
      expect(line('30m').textContent).toContain(text);
      expect(h.findButton('Try again')).toBeUndefined();
      expect(h.findButton('Close')).toBeDefined();
      expect(s.log).toEqual(['collect LABU 30m']);
    });
  }

  it('a failure of the sim step is on its own line; the candle lines stay done', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: false });
    await s.ok('daily', { ok: true, count: 300 });
    await s.fail('run', new ApiError(422, 'not-enough-bars'));
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'done', 'done', 'failed']);
    expect(line('sim').textContent).toContain('The price provider has no daily prices in this range.');
    expect(line('30m').textContent).not.toContain('daily prices in this range');
    expect(done).toEqual([]);

    await h.click('Try again');
    expect(s.log.slice(-1)).toEqual(['run LABU']);
    expect(state('sim')).toBe('running');
  });

  it('Cancel while a step runs calls onClose with that request and starts no later step', async () => {
    const s = stubs();
    await mount(s);
    await h.click('Cancel');
    expect(closes).toHaveLength(1);
    expect(closes[0]).toBeInstanceOf(Promise);
    await s.ok('collect30m', { ok: true, count: 10 });
    await closes[0];
    expect(s.log).toEqual(['collect LABU 30m']);
    expect(done).toEqual([]);
  });

  it('an unmounted popup starts no later step and never calls onDone', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: false });
    await act(async () => root.unmount());
    root = createRoot(container);
    await s.ok('daily', { ok: true, count: 3 });
    expect(s.log).toEqual(['daily LABU 2025-01-02 2025-12-31']);
    expect(done).toEqual([]);
  });

  it('survives StrictMode mounting twice: one request, and the steps go on', async () => {
    const s = stubs();
    await act(async () =>
      root.render(
        d(React.StrictMode, null, d(IbSimPrepare, { body: BODY, ready: { bars30m: 'done', bars1h: 'done', held: false }, onDone: (id: number) => done.push(id), onClose: () => undefined, bars: s.bars, sims: s.sims })),
      ),
    );
    await h.flush();
    await s.ok('daily', { ok: true, count: 3 });
    await s.ok('run', { id: 8 });
    expect(s.log).toEqual(['daily LABU 2025-01-02 2025-12-31', 'run LABU']);
    expect(done).toEqual([8]);
  });

  it('a second Try again while the request runs starts no second loop', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: false });
    await s.fail('daily', new ApiError(502, 'try-again'));
    const retry = h.button('Try again');
    await act(async () => {
      retry.click();
      retry.click();
    });
    await h.flush();
    expect(s.log).toEqual(['daily LABU 2025-01-02 2025-12-31', 'daily LABU 2025-01-02 2025-12-31']);
  });

  it('a held ticker: no request, the first open line says the ticker is held, Close only', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'needed', bars1h: 'needed', held: true });
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['failed', 'wait', 'wait', 'wait']);
    expect(line('30m').textContent).toContain("This ticker's candles are stopped.");
    expect(h.findButton('Try again')).toBeUndefined();
    expect(h.findButton('Cancel')).toBeUndefined();
    expect(h.findButton('Close')).toBeDefined();
    expect(s.log).toEqual([]);
  });

  it('held with both candle steps done: the daily line says it', async () => {
    const s = stubs();
    await mount(s, { bars30m: 'done', bars1h: 'done', held: true });
    expect(['30m', '1h', 'daily', 'sim'].map(state)).toEqual(['done', 'done', 'failed', 'wait']);
    expect(line('daily').textContent).toContain("This ticker's candles are stopped.");
    expect(h.findButton('Try again')).toBeUndefined();
    expect(s.log).toEqual([]);
  });

  it('Close after a failure calls onClose with no request', async () => {
    const s = stubs();
    await mount(s);
    await s.fail('collect30m', new ApiError(404, 'unknown-symbol'));
    await h.click('Close');
    expect(closes).toEqual([null]);
  });
});
