// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import { SIM_CYCLES, SIM_DAY_COUNTS, simDay, simDays, simDetail } from '../../../testing/ibSim';
import { vrDialogHelpers } from '../../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../../../api.call');
const { IbSimCycleTable } = await import('./IbSimCycleTable');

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

function stubs() {
  const log: string[] = [];
  const state = { failDays: false, failDay: false, gate: null as Promise<void> | null };
  const sims = {
    days: async (id: number, seq: number, offset: number, limit?: number) => {
      log.push(`days ${id} ${seq} ${offset} ${limit ?? ''}`.trim());
      if (state.gate) await state.gate;
      if (state.failDays && offset > 0) throw new ApiError(502, 'try-again');
      const all = simDays(seq);
      return { days: all.slice(offset, offset + (limit ?? 10)), total: all.length };
    },
    day: async (id: number, date: string) => {
      log.push(`day ${id} ${date}`);
      if (state.failDay) {
        state.failDay = false;
        throw new ApiError(502, 'try-again');
      }
      const seq = Number(date.slice(6, 7)) - 2;
      const found = simDays(seq).find((x) => x.date === date) as IbSimDayDto;
      return simDetail(found) as IbSimDayDetailDto;
    },
  };
  return { log, state, sims };
}

describe('IbSimCycleTable', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (s: ReturnType<typeof stubs>) => {
    await act(async () => root.render(d(IbSimCycleTable, { simId: 12, cycles: SIM_CYCLES, sims: s.sims })));
    await h.flush();
  };
  const q = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent ?? null;
  const cells = (id: string) => [...q(id)!.querySelectorAll('td')].map((c) => c.textContent);
  const days = (seq: number) => [...document.querySelectorAll(`[data-testid="ibSimCycleDays-${seq}"] [data-testid^="ibSimDay-"]`)];
  const click = async (id: string) => {
    await act(async () => (q(id) as HTMLElement).click());
    await h.flush();
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('lists the cycles oldest first, closed, with the open one marked and its result at the last close', async () => {
    const s = stubs();
    await mount(s);
    const rows = [...document.querySelectorAll('[data-testid^="ibSimCycle-"]')].map((r) => r.getAttribute('data-testid'));
    expect(rows).toEqual(['ibSimCycle-1', 'ibSimCycle-2', 'ibSimCycle-3']);
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Cycle', 'Start', 'End', 'Days', 'Pool', 'Highest T', 'Reverse days', 'Fees', 'Result', '%',
    ]);
    expect(cells('ibSimCycle-1')).toEqual(['1', '2025-03-01', '2025-03-23', '23', '$10,000.00', '9.412', '–', '$18.40', '+$412.75', '+4.1%']);
    expect(cells('ibSimCycle-2')).toEqual(['2', '2025-04-01', '2025-04-02', '2', '$10,000.00', '40.000', '31', '$71.15', '-$655.20', '-6.6%']);
    expect(cells('ibSimCycle-3')).toEqual([
      '3 open at the end', '2025-05-01', '—', '1', '$10,000.00', '11.208', '–', '$6.70', '-$108.30at the last close', '-1.1%',
    ]);
    expect(q('ibSimCycle-1')!.textContent).not.toContain('open at the end');
    expect(document.querySelector('[data-testid^="ibSimCycleDays-"]')).toBeNull();
    expect(s.log).toEqual([]);
  });

  it('opening a cycle shows its line and reads its first days once; closing and opening again reads nothing', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-2');
    expect(s.log).toEqual(['days 12 2 0 10']);
    expect(text('ibSimCycleLine-2')).toBe('Surplus $123.45 · 40 splits · volatility 20% · fee 0.070%');
    expect(days(2).map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimDay-2025-04-01', 'ibSimDay-2025-04-02']);
    expect(q('ibSimDayMore-2')).toBeNull();
    await click('ibSimCycle-2');
    expect(q('ibSimCycleDays-2')).toBeNull();
    await click('ibSimCycle-2');
    expect(days(2)).toHaveLength(2);
    expect(s.log).toEqual(['days 12 2 0 10']);
  });

  it('a cycle of 23 days shows 10, then 10 more, then the last 3, and the button is gone', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-1');
    expect(days(1)).toHaveLength(10);
    expect(text('ibSimDayMore-1')).toBe('Show 10 more days');
    expect(text('ibSimDayCount-1')).toBe('10 of 23 days');
    await click('ibSimDayMore-1');
    expect(s.log).toEqual(['days 12 1 0 10', 'days 12 1 10 10']);
    expect(days(1)).toHaveLength(20);
    expect(days(1)[10]!.getAttribute('data-testid')).toBe('ibSimDay-2025-03-11');
    expect(text('ibSimDayMore-1')).toBe('Show 3 more days');
    expect(text('ibSimDayCount-1')).toBe('20 of 23 days');
    await click('ibSimDayMore-1');
    expect(s.log.at(-1)).toBe('days 12 1 20 10');
    expect(days(1)).toHaveLength(23);
    expect(q('ibSimDayMore-1')).toBeNull();
    expect(q('ibSimDayCount-1')).toBeNull();
    await click('ibSimCycle-1');
    await click('ibSimCycle-1');
    expect(days(1)).toHaveLength(23);
    expect(s.log).toHaveLength(3);
  });

  it('the button is off while its request runs', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-1');
    let release!: () => void;
    s.state.gate = new Promise<void>((resolve) => (release = resolve));
    await act(async () => (q('ibSimDayMore-1') as HTMLElement).click());
    expect((q('ibSimDayMore-1') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => (q('ibSimDayMore-1') as HTMLElement).click());
    expect(s.log.filter((l) => l === 'days 12 1 10 10')).toHaveLength(1);
    release();
    await h.flush();
    expect(days(1)).toHaveLength(20);
    expect((q('ibSimDayMore-1') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a failed "show more" keeps the shown days, says so and offers the button again', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-1');
    s.state.failDays = true;
    await click('ibSimDayMore-1');
    expect(days(1)).toHaveLength(10);
    expect(q('ibSimCycleDays-1')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(text('ibSimDayMore-1')).toBe('Show 10 more days');
    expect((q('ibSimDayMore-1') as HTMLButtonElement).disabled).toBe(false);
    s.state.failDays = false;
    await click('ibSimDayMore-1');
    expect(days(1)).toHaveLength(20);
    expect(q('ibSimCycleDays-1')!.querySelector('[role="alert"]')).toBeNull();
  });

  it('the day table has its columns and words each day', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-2');
    expect([...q('ibSimCycleDays-2')!.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Day', 'Mode', 'T', 'Reference', 'Close', 'Filled', 'Shares', 'Average price', 'Cash',
    ]);
    expect(cells('ibSimDay-2025-04-01')).toEqual([
      '2025-04-01', 'First buy', '0.966', '$26.31', '$25.90', 'bought 9 · take-profit not reached', '9', '$26.37', '$9,758.27',
    ]);
    expect(SIM_DAY_COUNTS[2]).toBe(2);
    expect(simDay(2, 1).date).toBe('2025-04-02');
  });

  it('opening a day reads it once; closing and opening it again does not read it again', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-2');
    await click('ibSimDay-2025-04-02');
    expect(s.log).toEqual(['days 12 2 0 10', 'day 12 2025-04-02']);
    expect(q('ibSimDayDetail-2025-04-02')).not.toBeNull();
    await click('ibSimDay-2025-04-02');
    expect(q('ibSimDayDetail-2025-04-02')).toBeNull();
    await click('ibSimDay-2025-04-02');
    expect(q('ibSimDayDetail-2025-04-02')).not.toBeNull();
    expect(s.log).toEqual(['days 12 2 0 10', 'day 12 2025-04-02']);
  });

  it('a failed read of a day says so and "Retry" reads it again', async () => {
    const s = stubs();
    await mount(s);
    await click('ibSimCycle-2');
    s.state.failDay = true;
    await click('ibSimDay-2025-04-01');
    expect(q('ibSimDayDetail-2025-04-01')!.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...q('ibSimDayDetail-2025-04-01')!.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await h.flush();
    expect(q('ibSimDayDetail-2025-04-01')!.querySelector('[role="alert"]')).toBeNull();
    expect(q('ibSimDayState-2025-04-01')).not.toBeNull();
  });
});
