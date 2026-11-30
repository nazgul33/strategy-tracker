// IbLogEntry: each assumed day is worded once, by the day step of the row's explanation; a row logged before assumed days existed still renders.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExplainStep, IbLogDto, IbLogStateDto } from '../../api.ib.types';
import { IB_LOG, ibLog } from '../../testing/ib';
import { IB_DAY_FILLED, IB_DAY_MISFIT } from '../../testing/ibAssumed';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbLogEntry } = await import('./IbLogEntry');
const { LangProvider } = await import('../../i18n');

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

const withState = (over: Partial<IbLogStateDto>, explain: IbExplainStep[] = IB_LOG.explain): IbLogDto => ibLog({ explain, state: { ...IB_LOG.state, ...over } });

// The server's steps for the two days: a day step with its counts and one for a flagged day with none.
const DAY_STEP: IbExplainStep = {
  code: 'assumed-day',
  params: { date: '2026-12-07', close: '60.00', high: '61.20', filled: 2, notFilled: 4, uncertain: 1, notPlaced: 1, flag: '' },
};
const FLAG_STEP: IbExplainStep = {
  code: 'assumed-day',
  params: { date: '2026-12-08', close: '55.00', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0, flag: 'misfit' },
};
const DAY_SENTENCE = '2026-12-07: fills not booked. Assumed from the close $60.00: 2 filled, 4 not filled, 1 uncertain, 1 not placed.';
const FLAG_SENTENCE = "2026-12-08: The books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills.";

describe('IbLogEntry assumed days', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (entry: IbLogDto) => {
    await act(async () => root.render(d(LangProvider, null, d(IbLogEntry, { runId: 5, entry }))));
    await h.flush();
  };
  const explanation = () => [...container.querySelectorAll('[data-testid="ibExplain"] li')].map((li) => li.textContent);
  const count = (text: string) => (container.textContent!.split(text).length - 1);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('words each assumed day once: in the explanation, which carries the server\'s day steps, and not again under the state', async () => {
    await mount(withState({ assumedDays: [IB_DAY_FILLED, IB_DAY_MISFIT] }, [...IB_LOG.explain, DAY_STEP, FLAG_STEP]));
    expect(explanation().slice(-2)).toEqual([DAY_SENTENCE, FLAG_SENTENCE]);
    expect(count(DAY_SENTENCE)).toBe(1);
    expect(count(FLAG_SENTENCE)).toBe(1);
    expect(container.querySelector('[data-testid="ibLogAssumedDays"]')).toBeNull();
  });

  it('renders a row logged before assumed days existed, with no such field, and does not break', async () => {
    const old = withState({});
    delete (old.state as Partial<IbLogStateDto>).assumedDays;
    delete (old.state as Partial<IbLogStateDto>).notCountedYet;
    await mount(old);
    expect(container.querySelector('[data-testid="ibLogState"]')).not.toBeNull();
    expect(explanation()).toHaveLength(IB_LOG.explain.length);
  });

  it('words the day in Korean once', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount(withState({ assumedDays: [IB_DAY_FILLED] }, [...IB_LOG.explain, DAY_STEP]));
    const last = explanation().at(-1)!;
    expect(last).toContain('2026-12-07');
    expect(last).toContain('$60.00');
    expect(last).not.toMatch(/[{}]|ib\./);
    expect(count(last)).toBe(1);
  });
});
