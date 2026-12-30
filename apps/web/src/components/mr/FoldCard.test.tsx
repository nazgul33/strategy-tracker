// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MR_FOLD_KEY, MrFoldCard } = await import('./FoldCard');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrFoldCard', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        d(
          React.Fragment,
          null,
          d(MrFoldCard, { id: 'chart', title: 'Price history', children: d('p', { id: 'chartBody' }, 'the chart') }),
          d(MrFoldCard, { id: 'buckets', title: 'Buckets', children: d('p', { id: 'bucketsBody' }, 'the buckets') }),
        ),
      ),
    );
  };
  const unmount = () => {
    act(() => root.unmount());
    container.remove();
  };

  const button = (id: 'chart' | 'buckets') => document.querySelector<HTMLButtonElement>(`[data-testid="mrFold-${id}"]`)!;
  const click = (id: 'chart' | 'buckets') => act(() => button(id).click());
  const open = (id: 'chart' | 'buckets') => {
    const expanded = button(id).getAttribute('aria-expanded') === 'true';
    const shown = document.getElementById(`${id}Body`)!.closest('[hidden]') === null;
    expect(shown).toBe(expanded);
    return expanded;
  };
  const stored = () => JSON.parse(localStorage.getItem(MR_FOLD_KEY) ?? 'null') as unknown;

  beforeEach(() => localStorage.removeItem(MR_FOLD_KEY));

  afterEach(() => {
    unmount();
    localStorage.removeItem(MR_FOLD_KEY);
  });

  it('starts open with nothing stored', () => {
    mount();
    expect([open('chart'), open('buckets')]).toEqual([true, true]);
    expect(button('chart').textContent).toContain('Price history');
    expect(button('chart').closest('h2')).not.toBeNull();
    expect(localStorage.getItem(MR_FOLD_KEY)).toBeNull();
  });

  it('a click folds it, hides the children, keeps them mounted and stores { chart: true }', () => {
    mount();
    const body = document.getElementById('chartBody');
    click('chart');
    expect(open('chart')).toBe(false);
    expect(document.getElementById('chartBody')).toBe(body);
    expect(stored()).toEqual({ chart: true });
    click('chart');
    expect(open('chart')).toBe(true);
    expect(stored()).toEqual({ chart: false });
  });

  it('the two cards keep separate choices in one stored object', () => {
    mount();
    click('chart');
    click('buckets');
    click('chart');
    expect([open('chart'), open('buckets')]).toEqual([true, false]);
    expect(stored()).toEqual({ chart: false, buckets: true });
  });

  it('a stored fold is read on mount', () => {
    localStorage.setItem(MR_FOLD_KEY, '{"buckets":true}');
    mount();
    expect([open('chart'), open('buckets')]).toEqual([true, false]);
  });

  it('junk in storage or a throwing localStorage gives an open card and no throw', () => {
    for (const junk of ['not json', 'null', '7', '"chart"', '[true]', '{"chart":"yes","buckets":1}']) {
      localStorage.setItem(MR_FOLD_KEY, junk);
      mount();
      expect({ junk, chart: open('chart'), buckets: open('buckets') }).toEqual({ junk, chart: true, buckets: true });
      click('chart');
      expect(open('chart')).toBe(false);
      unmount();
    }
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });
    try {
      mount();
      expect([open('chart'), open('buckets')]).toEqual([true, true]);
      click('chart');
      expect(open('chart')).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', real);
    }
  });
});
