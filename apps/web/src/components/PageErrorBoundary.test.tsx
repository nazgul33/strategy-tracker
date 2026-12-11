// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PageErrorBoundary } = await import('./PageErrorBoundary');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

function Boom(): never {
  throw new Error('render exploded');
}

describe('PageErrorBoundary', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let logged: unknown[][];
  const realError = console.error;

  beforeEach(() => {
    logged = [];
    console.error = (...a: unknown[]) => void logged.push(a);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    console.error = realError;
  });

  const show = (resetOn: unknown, child: unknown, reload: () => void = () => {}) =>
    act(async () => root.render(d(PageErrorBoundary, { resetOn, reload, children: child as never })));

  it('shows its children while nothing throws', async () => {
    await show('a', d('p', { 'data-testid': 'ok' }, 'fine'));
    expect(container.querySelector('[data-testid="ok"]')?.textContent).toBe('fine');
    expect(container.querySelector('[data-testid="pageError"]')).toBeNull();
  });

  it('a render error shows the worded card with a Reload page action, and logs the error', async () => {
    await show('a', d(Boom));
    const card = container.querySelector('[data-testid="pageError"]')!;
    expect(card.getAttribute('role')).toBe('alert');
    expect(card.querySelector('h2')?.textContent).toBe('Something went wrong on this page.');
    expect(card.textContent).toContain('This page could not be shown. The menu still works; reload the page to try again.');
    expect(card.textContent).not.toContain('render exploded');
    expect(logged.some((l) => l.some((x) => String(x).includes('render exploded')))).toBe(true);
  });

  it('Reload page calls the reload action', async () => {
    let reloads = 0;
    await show('a', d(Boom), () => {
      reloads += 1;
    });
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Reload page')!;
    await act(async () => btn.click());
    expect(reloads).toBe(1);
  });

  it('stays on the card while the reset key is the same, and shows the children again when it changes', async () => {
    await show('a', d(Boom));
    expect(container.querySelector('[data-testid="pageError"]')).not.toBeNull();
    await show('a', d('p', { 'data-testid': 'ok' }, 'fine'));
    expect(container.querySelector('[data-testid="pageError"]')).not.toBeNull();
    await show('b', d('p', { 'data-testid': 'ok' }, 'fine'));
    expect(container.querySelector('[data-testid="pageError"]')).toBeNull();
    expect(container.querySelector('[data-testid="ok"]')?.textContent).toBe('fine');
  });

  it('a child that throws again after a reset shows the card again', async () => {
    await show('a', d(Boom));
    await show('b', d(Boom));
    expect(container.querySelector('[data-testid="pageError"]')).not.toBeNull();
  });
});
