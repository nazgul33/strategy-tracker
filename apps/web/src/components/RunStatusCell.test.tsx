// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../testing/dom';
import { openSplit, PAUSE_LINE, STAYS_TEXT } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunStatusCell } = await import('./RunStatusCell');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const NOTE = "No orders yet for this day: today's price moved like a stock split. Answer it on the run page.";
const RESUME_LINE = 'Paused by a split, nothing left to answer: resume it';

describe('RunStatusCell', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const mount = (props: Omit<Parameters<typeof RunStatusCell>[0], 'id'>) => act(async () => root.render(d(RunStatusCell, { id: 4, ...props })));

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it.each([
    ['an open split', { status: 'paused', splitHold: openSplit(), pauseCause: 'split' }, PAUSE_LINE],
    ['an open split of a run he paused', { status: 'paused', splitHold: openSplit(), pauseCause: null }, PAUSE_LINE + STAYS_TEXT],
    ['paused by a split with nothing open', { status: 'paused', splitHold: null, pauseCause: 'split' }, RESUME_LINE],
    ['paused by him', { status: 'paused', splitHold: null, pauseCause: null }, null],
    ['active', { status: 'active', splitHold: null, pauseCause: null }, null],
    ['closed', { status: 'closed', splitHold: null, pauseCause: 'split' }, null],
  ] as const)('%s', async (_name, props, line) => {
    await mount(props);
    expect(byId('splitHoldBadge-4')?.textContent ?? null).toBe(line);
    expect(byId('runNote-4')).toBeNull();
  });

  it('shows a note under the status in the warning tone', async () => {
    await mount({ status: 'active', note: NOTE });
    expect(byId('runNote-4')!.textContent).toBe(NOTE);
    expect(byId('runNote-4')!.className).toContain('text-warning');
    await mount({ status: 'active', note: null });
    expect(byId('runNote-4')).toBeNull();
  });
});
