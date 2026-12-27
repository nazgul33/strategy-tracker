// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { SplitBoardDto, SplitEntryState } from '../api.splitcalendar';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { notSeen, ratiosDiffer, splitBoard, splitEntryRow } from '../testing/splitCalendar';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitCalendarTable } = await import('./SplitCalendarTable');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const ALL_STATES: SplitEntryState[] = ['upcoming', 'recorded', 'owner', 'waiting', 'decision', 'dismissed', 'gone'];

describe('SplitCalendarTable', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let decided: [number, string][] = [];
  let busyNow = false;

  beforeEach(() => {
    installFetchStub([]);
    decided = [];
    busyNow = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async (board: SplitBoardDto) => {
    await act(async () => root.render(d(LangProvider, null, d(SplitCalendarTable, { board, busy: busyNow, decide: async (id: number, action: string) => { decided.push([id, action]); } }))));
    await flush();
  };
  const rowOf = (id: number) => container.querySelector(`[data-testid="split-entry-${id}"]`)!;
  const cells = (id: number) => [...rowOf(id).querySelectorAll('td')].map((td) => td.textContent);
  const press = async (id: number, label: string) => {
    const b = [...rowOf(id).querySelectorAll('button')].find((x) => x.textContent === label)!;
    await act(async () => b.click());
    await flush();
  };
  const everyState = () => ALL_STATES.map((state, i) => splitEntryRow(state, { id: i + 1, ticker: `T${i + 1}` }));

  it('lists the entries under a heading and the columns, newest day first, one row each, with the ticker, the day, the ratio and the state, an unread ratio as its text in quotes', async () => {
    await render(splitBoard({
      entries: [
        splitEntryRow('recorded', { id: 1, ticker: 'OLD', effectiveOn: '2026-11-20', numerator: 3, denominator: 2 }),
        splitEntryRow('upcoming', { id: 2, ticker: 'BBB', effectiveOn: '2026-12-10', numerator: 1, denominator: 10 }),
        splitEntryRow('waiting', { id: 3, ticker: 'AAA', effectiveOn: '2026-12-10' }),
        splitEntryRow('upcoming', { id: 7, ticker: 'RAW', effectiveOn: '2026-11-01', numerator: null, denominator: null, ratioText: 'Special' }),
      ],
    }));
    expect(container.querySelector('h2')?.textContent).toBe('Split calendar');
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Ticker', 'Day', 'Ratio', 'State', 'Actions']);
    expect([...container.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-testid'))).toEqual(['split-entry-3', 'split-entry-2', 'split-entry-1', 'split-entry-7']);
    expect(cells(2).slice(0, 4)).toEqual(['BBB', '2026-12-10', '1-for-10', 'Upcoming']);
    expect(cells(1).slice(0, 4)).toEqual(['OLD', '2026-11-20', '3-for-2', 'Recorded']);
    expect(cells(7)[2]).toBe('"Special"');
  });

  it('words each state, with "Dismiss" on an upcoming and a waiting entry, "Take back" on a dismissed one, and no button on the rest', async () => {
    await render(splitBoard({ entries: everyState() }));
    expect(ALL_STATES.map((_, i) => cells(i + 1)[3])).toEqual([
      'Upcoming', 'Recorded', 'Entered by you', 'Waiting for the provider', 'Needs your decision', 'Dismissed', 'Gone from the calendar',
    ]);
    const buttons = ALL_STATES.map((_, i) => [...rowOf(i + 1).querySelectorAll('button')].map((b) => b.textContent));
    expect(buttons).toEqual([['Dismiss'], [], [], ['Dismiss'], [], ['Take back'], []]);
  });

  it('a decision entry has "Dismiss" only when a not-seen item is open for it: the server refuses it for an entry a provider\'s split records', async () => {
    const entries = [splitEntryRow('decision', { id: 8, ticker: 'NSN' }), splitEntryRow('decision', { id: 9, ticker: 'RDF' }), splitEntryRow('decision', { id: 10, ticker: 'OTH' })];
    await render(splitBoard({ entries, decisions: [notSeen(), ratiosDiffer()] }));
    expect([...rowOf(8).querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Dismiss']);
    expect([...rowOf(9).querySelectorAll('button')].map((b) => b.textContent)).toEqual([]);
    expect([...rowOf(10).querySelectorAll('button')].map((b) => b.textContent)).toEqual([]);
  });

  it('a run entry reads "Answered on a run" and has "Dismiss"', async () => {
    await render(splitBoard({ entries: [splitEntryRow('run', { id: 4, ticker: 'RUN' })] }));
    expect(cells(4)[3]).toBe('Answered on a run');
    expect([...rowOf(4).querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Dismiss']);
    await press(4, 'Dismiss');
    expect(decided).toEqual([[4, 'dismiss']]);
  });

  it('"Dismiss" asks the page to send dismiss for the entry and "Take back" restore, and sends nothing itself', async () => {
    await render(splitBoard({ entries: everyState() }));
    await press(1, 'Dismiss');
    await press(6, 'Take back');
    expect(decided).toEqual([[1, 'dismiss'], [6, 'restore']]);
  });

  it('every button is off while the page says a request runs', async () => {
    busyNow = true;
    await render(splitBoard({ entries: everyState() }));
    const all = [...container.querySelectorAll('button')] as HTMLButtonElement[];
    expect(all).toHaveLength(3);
    expect(all.every((b) => b.disabled)).toBe(true);
  });

  it('says when the calendar was last read, in New York time, and warns when that is more than two days ago; never read says only that (the server also sends stale then, which would be false)', async () => {
    await render(splitBoard({ entries: [splitEntryRow('upcoming')], readAt: '2026-12-01T13:05:00.000Z' }));
    expect(container.querySelector('[data-split-read]')?.textContent).toBe('Last read 2026-12-01 08:05 ET');
    expect(container.querySelector('[data-split-stale]')).toBeNull();
    await render(splitBoard({ entries: [splitEntryRow('upcoming')], readAt: '2026-11-28T13:05:00.000Z', stale: true }));
    expect(container.querySelector('[data-split-read]')?.textContent).toBe('Last read 2026-11-28 08:05 ET');
    expect(container.querySelector('[data-split-stale]')?.textContent).toBe('The calendar could not be read for more than two days; this list may be out of date.');
    await render(splitBoard({ readAt: null, stale: true }));
    expect(container.querySelector('[data-split-read]')?.textContent).toBe('The calendar has not been read yet.');
    expect(container.querySelector('[data-split-stale]')).toBeNull();
  });

  it('says that no split is listed when there is no entry, with no table', async () => {
    await render(splitBoard());
    expect(container.textContent).toContain('No split is listed for your tickers.');
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelector('h2')?.textContent).toBe('Split calendar');
    expect(container.querySelector('[data-split-read]')).not.toBeNull();
  });
});
