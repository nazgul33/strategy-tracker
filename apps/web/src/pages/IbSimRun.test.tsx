// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSimDayDetailDto, IbSimDto } from '../api.ib.sim.types';
import { SIM_1, simDays, simDetail } from '../testing/ibSim';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../api.call');
const { IbSimRunPage } = await import('./IbSimRun');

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

describe('IbSimRunPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const sims = (sim: IbSimDto = SIM_1, detail: (date: string) => IbSimDayDetailDto = (date) => simDetail(simDays(2).find((x) => x.date === date)!)) => ({
    get: async (id: number) => {
      if (id !== sim.id) throw new ApiError(404, 'not-found');
      return sim;
    },
    days: async (_id: number, seq: number, offset: number, limit?: number) => {
      const all = simDays(seq);
      return { days: all.slice(offset, offset + (limit ?? 10)), total: all.length };
    },
    day: async (_id: number, date: string) => detail(date),
  });
  const mount = async (id: number, api = sims()) => {
    await act(async () => root.render(d(IbSimRunPage, { id, sims: api })));
    await h.flush();
  };
  const q = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent ?? null;
  const click = async (id: string) => {
    await act(async () => (q(id) as HTMLElement).click());
    await h.flush();
  };
  const withFigures = (over: Partial<IbSimDto['figures']>, rest: Partial<IbSimDto> = {}): IbSimDto => ({
    ...SIM_1, ...rest, figures: { ...SIM_1.figures, ...over },
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('the head line, the six figures and the note of a sim with 1-hour days', async () => {
    await mount(12);
    expect(document.querySelector('h1')!.textContent).toBe('Sim #12 · SOXL');
    expect(text('ibSimHead')).toBe('2025-03-01 → 2025-05-01 · pool $10,000.00 · 40 splits · volatility 20% · take-profit 20% (Normal) · fee 0.070% · compounding off');
    expect(text('ibSimFig-endValue')).toBe('End value$12,914.30');
    expect(text('ibSimFig-result')).toBe('Result+$2,914.30 (+29.1%)');
    expect(q('ibSimFig-result')!.querySelector('span')!.className).toContain('text-positive');
    expect(text('ibSimFig-cycles')).toBe('Cycles3 (2 finished)');
    expect(text('ibSimFig-deepestLoss')).toBe('Deepest loss-23.4% 2025-04-08');
    expect(text('ibSimFig-reverseDays')).toBe('Days in reverse mode31');
    expect(text('ibSimFig-fees')).toBe('Fees$184.20');
    expect(text('ibSimNote')).toBe(
      'Days before 2025-04-01 are judged on 1-hour candles (reference price = the 04:00 open); later days on 30-minute candles, as a real run.',
    );
    expect(q('ibSimStopped')).toBeNull();
    expect(q('ibSimAgain')!.getAttribute('href')).toBe('#/ib/sim?again=12');
    expect(q('ibSimAgain')!.textContent).toBe('Run again with these settings');
  });

  it('says where reverse mode starts for a sim that set it', async () => {
    await mount(12, sims({ ...SIM_1, settings: { ...SIM_1.settings, reverseAboveTenths: 174 } }));
    expect(text('ibSimReverseAbove')).toBe('Reverse mode starts above T = 17.4.');
  });

  it('a sim with the box shows "Reverse mode also starts on a close below average × (1 − accepted volatility range)."', async () => {
    await mount(12, sims({ ...SIM_1, settings: { ...SIM_1.settings, reverseOnPrice: true } }));
    expect(text('ibSimReversePrice')).toBe('Reverse mode also starts on a close below average × (1 − accepted volatility range).');
  });

  it('says nothing about the price trigger for a sim without the box', async () => {
    await mount(12);
    expect(text('ibSimHead')).not.toBeNull();
    expect(q('ibSimReversePrice')).toBeNull();
  });

  it('says nothing about the price trigger for a sim with the box off', async () => {
    await mount(12, sims({ ...SIM_1, settings: { ...SIM_1.settings, reverseOnPrice: false } }));
    expect(text('ibSimHead')).not.toBeNull();
    expect(q('ibSimReversePrice')).toBeNull();
  });

  it('says nothing about it for a sim whose value is null or absent', async () => {
    await mount(12, sims({ ...SIM_1, settings: { ...SIM_1.settings, reverseAboveTenths: null } }));
    expect(text('ibSimHead')).not.toBeNull();
    expect(q('ibSimReverseAbove')).toBeNull();
  });

  it('says nothing about it for a sim stored before the setting', async () => {
    await mount(12);
    expect(text('ibSimHead')).not.toBeNull();
    expect(q('ibSimReverseAbove')).toBeNull();
  });

  it('words a loss, a loc take-profit and compounding', async () => {
    const sim = withFigures({ resultCents: -150_000, deepestLossCents: null, deepestLossOn: null }, { settings: { ...SIM_1.settings, takeProfitType: 'loc', compounding: true } });
    await mount(12, sims(sim));
    expect(text('ibSimHead')).toContain('take-profit 20% (LOC) · fee 0.070% · compounding on');
    expect(text('ibSimFig-result')).toBe('Result-$1,500.00 (-15.0%)');
    expect(q('ibSimFig-result')!.querySelector('span')!.className).toContain('text-destructive');
    expect(text('ibSimFig-deepestLoss')).toBe('Deepest lossnone');
  });

  it('no note when every day had 30-minute candles; the no-funds line when the sim stopped', async () => {
    await mount(12, sims(withFigures({ first30mDay: SIM_1.firstDay })));
    expect(q('ibSimNote')).toBeNull();
    expect(q('ibSimStopped')).toBeNull();
    await act(async () => root.render(null));
    await mount(12, sims(withFigures({ first30mDay: '2025-02-01' }, { stopReason: 'no-funds', stoppedOn: '2025-05-02' })));
    expect(q('ibSimNote')).toBeNull();
    expect(text('ibSimStopped')).toBe('The simulation stopped before 2025-05-02: the reserve cannot fund a new cycle.');
  });

  it('says so when no day had 30-minute candles', async () => {
    await mount(12, sims(withFigures({ first30mDay: null })));
    expect(text('ibSimNote')).toBe(
      'No day of this range had 30-minute candles: days are judged on 1-hour candles (reference price = the 04:00 open) or, without candles, on daily prices.',
    );
  });

  it('opening a day shows the state, the orders with what happened, the Why and the end of day', async () => {
    await mount(12);
    await click('ibSimCycle-2');
    await click('ibSimDay-2025-04-02');
    const detail = q('ibSimDayDetail-2025-04-02')!;
    expect(detail.querySelector('[data-testid="ibSimDayState-2025-04-02"] h4')!.textContent).toBe('State that morning');
    expect(detail.querySelector('[data-testid="ibLogState"]')!.textContent).toContain('Cycle2');
    expect(detail.querySelector('[data-testid="ibSimDayOrders-2025-04-02"] h4')!.textContent).toBe('Orders and what happened');
    expect(detail.querySelectorAll('[data-testid="ibAssumedRow"]').length).toBeGreaterThan(0);
    expect(detail.querySelector('[data-testid="ibAssumedRow"]')!.textContent).toContain('filled 3 @ $60.00');
    const steps = [...detail.querySelectorAll('[data-testid="ibExplain"] li')];
    expect(steps).toHaveLength(13);
    expect(steps.at(-1)!.textContent).toContain('the stored prices do not show it reached while the order was live');
    expect(text('ibSimDayEnd-2025-04-02')).toBe('End of day: 10 shares, average $26.37, cash $9,757.27.');
    expect(q('ibSimDayFlag-2025-04-02')).toBeNull();
  });

  it('a 1-hour day reads "04:00 open, 1-hour candle" in its state and its Why', async () => {
    const api = sims(SIM_1, (date) => simDetail(simDays(2).find((x) => x.date === date)!, { candles: '1h' }));
    await mount(12, api);
    await click('ibSimCycle-2');
    await click('ibSimDay-2025-04-01');
    const detail = q('ibSimDayDetail-2025-04-01')!;
    expect(detail.querySelector('[data-testid="ibLogState"]')!.textContent).toContain('$26.31 (04:00 open, 1-hour candle)');
    const why = [...detail.querySelectorAll('[data-testid="ibExplain"] li')].map((li) => li.textContent);
    expect(why.some((line) => line!.includes('04:00 open, 1-hour candle'))).toBe(true);
    expect(why.some((line) => line!.includes('pre-market price'))).toBe(false);
  });

  it('a 30-minute day reads "pre-market price"', async () => {
    await mount(12);
    await click('ibSimCycle-2');
    await click('ibSimDay-2025-04-01');
    expect(q('ibSimDayDetail-2025-04-01')!.querySelector('[data-testid="ibLogState"]')!.textContent).toContain('(pre-market price)');
  });

  it('a day with no close shows its orders and "no close"', async () => {
    const noClose = (date: string) => ({ ...simDays(2).find((x) => x.date === date)!, close: null, flag: 'no-close' as const, candles: 'none' as const });
    const api = {
      ...sims(SIM_1, (date) => simDetail(noClose(date), { assumed: null, assumedExplain: [] })),
      days: async () => ({ days: simDays(2).map((x) => noClose(x.date)), total: 2 }),
    };
    await mount(12, api);
    await click('ibSimCycle-2');
    expect(q('ibSimDay-2025-04-01')!.textContent).toContain('no close');
    await click('ibSimDay-2025-04-01');
    const detail = q('ibSimDayDetail-2025-04-01')!;
    expect(detail.querySelectorAll('[data-testid="ibOrderRow"]')).toHaveLength(7);
    expect(detail.querySelector('[data-testid="ibAssumedRow"]')).toBeNull();
    expect(text('ibSimDayFlag-2025-04-01')).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
  });

  it('a misfit day shows its orders and the flag text, not an assumed table', async () => {
    const api = sims(SIM_1, (date) => {
      const day = { ...simDays(2).find((x) => x.date === date)!, flag: 'misfit' as const };
      return simDetail(day, { assumed: { date, close: '550000', high: null, flag: 'misfit', open: true, rows: [] }, assumedExplain: [] });
    });
    await mount(12, api);
    await click('ibSimCycle-2');
    await click('ibSimDay-2025-04-01');
    const detail = q('ibSimDayDetail-2025-04-01')!;
    expect(detail.querySelectorAll('[data-testid="ibOrderRow"]')).toHaveLength(7);
    expect(detail.querySelector('[data-testid="ibAssumedRow"]')).toBeNull();
    expect(text('ibSimDayFlag-2025-04-01')).toBe("The books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills.");
  });

  it('an unknown sim shows the not-found note', async () => {
    await mount(99);
    expect(document.body.textContent).toContain('This simulation does not exist. It may have been deleted.');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('a[href="#/ib/sim"]')).not.toBeNull();
    expect(q('ibSimCycle-1')).toBeNull();
  });

  it('any other failure of the read is worded with a retry that reads again', async () => {
    let fail = true;
    const api = { ...sims(), get: async () => { if (fail) throw new ApiError(502, 'try-again'); return SIM_1; } };
    await mount(12, api);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The request did not go through. Try again.');
    fail = false;
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await h.flush();
    expect(document.querySelector('h1')!.textContent).toBe('Sim #12 · SOXL');
  });
});
