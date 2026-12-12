import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { DisplayZoneProvider, useDisplayZone, useStamp } = await import('./displayZone');
const { ZONE_KEY } = await import('./zone');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  localStorage.removeItem(ZONE_KEY);
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container.remove();
  localStorage.removeItem(ZONE_KEY);
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

function Probe({ iso = '2026-12-11 23:03:02' }: { iso?: string }) {
  const stamp = useStamp();
  return d('span', { 'data-probe': '' }, stamp(iso));
}

function Switch({ to = 'Asia/Seoul' }: { to?: string }) {
  const { setZone } = useDisplayZone();
  return d('button', { onClick: () => setZone(to) }, 'switch');
}

function render(node: React.ReactElement, provided = true) {
  root = createRoot(container);
  return act(() => root.render(provided ? d(DisplayZoneProvider, null, node) : node));
}

const shown = () => [...container.querySelectorAll('[data-probe]')].map((el) => el.textContent);

describe('DisplayZoneProvider', () => {
  it('shows UTC with nothing stored, and without a provider', async () => {
    await render(d(Probe));
    expect(shown()).toEqual(['2026-12-11 23:03']);
    act(() => root.unmount());
    await render(d(Probe), false);
    expect(shown()).toEqual(['2026-12-11 23:03']);
  });

  it('reads the stored zone', async () => {
    localStorage.setItem(ZONE_KEY, 'Europe/Paris');
    await render(d(Probe));
    expect(shown()).toEqual(['2026-12-12 00:03']);
    act(() => root.unmount());
    localStorage.setItem(ZONE_KEY, 'ny');
    await render(d(Probe));
    expect(shown()).toEqual(['2026-12-11 18:03']);
  });

  it('a stored value that is no zone shows UTC', async () => {
    localStorage.setItem(ZONE_KEY, 'Mars/Phobos');
    await render(d(Probe));
    expect(shown()).toEqual(['2026-12-11 23:03']);
    expect(localStorage.getItem(ZONE_KEY)).toBe('utc');
  });

  it('setZone re-renders every stamp on screen and stores the choice', async () => {
    await render(d('div', null, d(Probe), d(Probe), d(Switch)));
    expect(shown()).toEqual(['2026-12-11 23:03', '2026-12-11 23:03']);
    await act(async () => container.querySelector('button')!.click());
    expect(shown()).toEqual(['2026-12-12 08:03', '2026-12-12 08:03']);
    expect(localStorage.getItem(ZONE_KEY)).toBe('Asia/Seoul');
  });

  it('setZone stores a typed name in its canonical form', async () => {
    await render(d(Switch, { to: 'asia/seoul' }));
    await act(async () => container.querySelector('button')!.click());
    expect(localStorage.getItem(ZONE_KEY)).toBe('Asia/Seoul');
  });

  it('setZone keeps utc, local and ny, and maps a name that is New York to ny', async () => {
    for (const [to, stored] of [['utc', 'utc'], ['local', 'local'], ['ny', 'ny'], ['America/New_York', 'ny'], ['UTC', 'utc']]) {
      await render(d(Switch, { to }));
      await act(async () => container.querySelector('button')!.click());
      expect(localStorage.getItem(ZONE_KEY)).toBe(stored);
      act(() => root.unmount());
    }
  });

  it('a bare date is unchanged under every setting', async () => {
    for (const stored of ['utc', 'ny', 'Europe/Paris', 'Pacific/Kiritimati']) {
      localStorage.setItem(ZONE_KEY, stored);
      await render(d(Probe, { iso: '2026-12-11' }));
      expect(shown()).toEqual(['2026-12-11']);
      act(() => root.unmount());
    }
  });
});
