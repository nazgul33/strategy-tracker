// IbLogEntry: the assumed days a row's state carries, and a row logged before they were (no such field).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLogDto, IbLogStateDto } from '../../api.ib.types';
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

const withState = (over: Partial<IbLogStateDto>): IbLogDto => ibLog({ state: { ...IB_LOG.state, ...over } });

describe('IbLogEntry assumed days', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (entry: IbLogDto) => {
    await act(async () => root.render(d(LangProvider, null, d(IbLogEntry, { runId: 5, entry }))));
    await h.flush();
  };
  const lines = () => [...container.querySelectorAll('[data-testid="ibLogAssumedDays"] p')].map((p) => p.textContent);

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

  it('lists one line per assumed day under the state, worded as the explanation words its day step', async () => {
    await mount(withState({ assumedDays: [IB_DAY_FILLED, IB_DAY_MISFIT] }));
    expect(lines()).toEqual([
      '2026-12-07: fills not booked. Assumed from the close $60.00: 2 filled, 4 not filled, 1 uncertain, 1 not placed.',
      "2026-12-08: The books cannot carry what the close implies for that day's orders. Nothing is assumed; book that day's fills.",
    ]);
    const state = container.querySelector('[data-testid="ibLogState"]')!;
    const block = container.querySelector('[data-testid="ibLogAssumedDays"]')!;
    expect(state.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows nothing extra for a row logged before assumed days existed, and does not break', async () => {
    const old = withState({});
    delete (old.state as Partial<IbLogStateDto>).assumedDays;
    delete (old.state as Partial<IbLogStateDto>).notCountedYet;
    await mount(old);
    expect(container.querySelector('[data-testid="ibLogAssumedDays"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibLogState"]')).not.toBeNull();
  });

  it('shows nothing extra for a row whose list is empty', async () => {
    await mount(withState({ assumedDays: [], notCountedYet: null }));
    expect(container.querySelector('[data-testid="ibLogAssumedDays"]')).toBeNull();
  });

  it('words the lines in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount(withState({ assumedDays: [IB_DAY_FILLED] }));
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('2026-12-07');
    expect(lines()[0]).toContain('$60.00');
    expect(lines()[0]).not.toMatch(/[{}]|ib\./);
  });
});
