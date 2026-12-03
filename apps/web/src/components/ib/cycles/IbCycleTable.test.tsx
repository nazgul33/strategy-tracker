// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { vrDialogHelpers } from '../../../testing/vrDialog';
import type { IbCycleDayLine } from './IbCycleDayTable';
import type { IbCycleLine } from './IbCycleTable';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCycleTable } = await import('./IbCycleTable');
const { DAY_PAGE } = await import('./IbCycleDayTable');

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

interface Day extends IbCycleDayLine {
  sent: string;
}

const cycle = (seq: number, over: Partial<IbCycleLine> = {}): IbCycleLine => ({
  seq,
  startDate: `2026-0${seq}-01`,
  endDate: null,
  days: 12,
  poolCents: 1_000_000,
  highestT: '3.500',
  reverseDays: 0,
  feesCents: 0,
  resultCents: null,
  ended: false,
  ...over,
});

const day = (cycleSeq: number, i: number, over: Partial<Day> = {}): Day => ({
  date: `2026-0${cycleSeq}-${String(i + 1).padStart(2, '0')}`,
  kind: 'first-half',
  reverseDay: null,
  t: '1.000',
  refPrice: '100000',
  close: '100000',
  shares: 5,
  avg: '100000',
  cashCents: 1000,
  sent: 'sent text',
  ...over,
});

const ALL: Record<number, Day[]> = { 1: Array.from({ length: 23 }, (_, i) => day(1, i)), 2: [day(2, 0, { kind: null, t: null, refPrice: null, close: null })] };

function mountProps(over: Record<string, unknown> = {}) {
  const log: string[] = [];
  const state = { fail: false };
  const props = {
    idPrefix: 'run',
    cycles: [cycle(1, { ended: true, resultCents: 12_345 }), cycle(2)],
    loadDays: async (seq: number, offset: number, limit: number) => {
      log.push(`days ${seq} ${offset} ${limit}`);
      if (state.fail) {
        state.fail = false;
        throw new Error('boom');
      }
      const all = ALL[seq] ?? [];
      return { days: all.slice(offset, offset + limit), total: all.length };
    },
    failureText: (err: unknown) => `failed: ${(err as Error).message}`,
    badge: (c: IbCycleLine) => (c.ended ? null : 'open'),
    cycleLine: (c: IbCycleLine) => `line ${c.seq}`,
    day: { filledText: (x: Day) => `filled ${x.date}`, renderDetail: (x: Day) => `detail ${x.date}` },
    ...over,
  };
  return { log, state, props };
}

describe('IbCycleTable', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (props: object) => {
    await act(async () => root.render(d(IbCycleTable as never, props)));
    await h.flush();
  };
  const q = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent ?? null;
  const cells = (id: string) => [...q(id)!.querySelectorAll('td')].map((c) => c.textContent);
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

  it('initiallyOpen opens those cycles and reads their first page of DAY_PAGE on mount', async () => {
    const m = mountProps({ initiallyOpen: [1] });
    await mount(m.props);
    expect(DAY_PAGE).toBe(10);
    expect(m.log).toEqual(['days 1 0 10']);
    expect(q('runCycleDays-1')).not.toBeNull();
    expect(q('runCycleDays-2')).toBeNull();
    expect(text('runCycleLine-1')).toBe('line 1');
    expect(document.querySelectorAll('[data-testid^="runDay-"]')).toHaveLength(10);
  });

  it('a null kind, t, reference or close reads "—"; resultCents null reads "—" in Result and %', async () => {
    const m = mountProps({ initiallyOpen: [2] });
    await mount(m.props);
    expect(cells('runCycle-2').slice(-2)).toEqual(['—', '—']);
    expect(cells('runCycle-1').slice(-2)).toEqual(['+$123.45', '+1.2%']);
    expect(cells('runDay-2026-02-01')).toEqual(['2026-02-01', '—', '—', '—', '—', 'filled 2026-02-01', '5', '$10.00', '$10.00']);
  });

  it('an ended cycle has no badge; a resultNote shows after the result only where it is not null', async () => {
    const m = mountProps({ resultNote: (c: IbCycleLine) => (c.ended ? null : 'at last close') });
    await mount(m.props);
    expect(cells('runCycle-1')[0]).toBe('1');
    expect(cells('runCycle-2')[0]).toBe('2 open');
    expect(cells('runCycle-1')[8]).toBe('+$123.45');
    expect(cells('runCycle-2')[8]).toBe('—at last close');
  });

  it('the Sent column shows only when sentText is given, between Close and Filled', async () => {
    const without = mountProps({ initiallyOpen: [2] });
    await mount(without.props);
    const heads = () => [...q('runCycleDays-2')!.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads()).toEqual(['Day', 'Mode', 'T', 'Reference', 'Close', 'Filled', 'Shares', 'Average price', 'Cash']);
    const withSent = mountProps({ initiallyOpen: [2], day: { filledText: (x: Day) => `filled ${x.date}`, sentText: (x: Day) => x.sent, renderDetail: () => null } });
    await mount(withSent.props);
    expect(heads()).toEqual(['Day', 'Mode', 'T', 'Reference', 'Close', 'Sent', 'Filled', 'Shares', 'Average price', 'Cash']);
    expect(cells('runDay-2026-02-01')[5]).toBe('sent text');
    expect(cells('runDay-2026-02-01')[6]).toBe('filled 2026-02-01');
  });

  it('"Show 10 more days" asks offset = days shown; the count line reads shown of total', async () => {
    const m = mountProps({ initiallyOpen: [1] });
    await mount(m.props);
    expect(text('runDayMore-1')).toBe('Show 10 more days');
    expect(text('runDayCount-1')).toBe('10 of 23 days');
    await click('runDayMore-1');
    expect(m.log).toEqual(['days 1 0 10', 'days 1 10 10']);
    expect(text('runDayMore-1')).toBe('Show 3 more days');
    expect(text('runDayCount-1')).toBe('20 of 23 days');
  });

  it('a day that arrived while the tab was open shifts the offsets: the repeated day is shown once', async () => {
    const m = mountProps({ initiallyOpen: [1] });
    const read = m.props.loadDays;
    let shifted = false;
    m.props.loadDays = async (seq: number, offset: number, limit: number) => {
      if (!shifted) return read(seq, offset, limit);
      // A new newest day has arrived: the second page starts with the day that was last on the first.
      const all = [day(1, 99), ...(ALL[1] ?? [])];
      return { days: all.slice(offset, offset + limit), total: all.length };
    };
    await mount(m.props);
    shifted = true;
    await click('runDayMore-1');
    const dates = [...document.querySelectorAll('[data-testid^="runDay-"]')].map((tr) => tr.getAttribute('data-testid'));
    expect(dates).toHaveLength(19);
    expect(new Set(dates).size).toBe(19);
    expect(text('runDayCount-1')).toBe('19 of 24 days');
  });

  it('a failed first read shows failureText and Retry, which reads again', async () => {
    const m = mountProps();
    m.state.fail = true;
    await mount(m.props);
    await click('runCycle-1');
    expect(q('runCycleDays-1')!.textContent).toContain('failed: boom');
    await click('runCycleRetry-1');
    expect(m.log).toEqual(['days 1 0 10', 'days 1 0 10']);
    expect(q('runCycleRetry-1')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="runDay-"]')).toHaveLength(10);
  });
});
