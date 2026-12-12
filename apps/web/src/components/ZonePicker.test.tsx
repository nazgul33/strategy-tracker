import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { LangProvider } = await import('../i18n');
const { DisplayZoneProvider } = await import('../displayZone');
const { ZONE_KEY } = await import('../zone');
const { setInputValue } = await import('../testing/dom');
const { ZonePicker } = await import('./ZonePicker');
const { ZoneSelect } = await import('./ZoneSelect');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NAMES = ['Asia/Seoul', 'America/New_York', 'Europe/Paris'];

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;
let closed: number;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  localStorage.removeItem(ZONE_KEY);
  closed = 0;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(ZONE_KEY);
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

function render(names: string[] = NAMES) {
  root = createRoot(container);
  return act(() =>
    root.render(
      d(
        LangProvider,
        null,
        d(DisplayZoneProvider, null, d(ZoneSelect, { onChoose: () => undefined }), d(ZonePicker, { names, onClose: () => void (closed += 1) })),
      ),
    ),
  );
}

const search = () => document.querySelector('[data-testid="zoneSearch"]') as HTMLInputElement;
const zones = () => [...document.querySelectorAll('[data-zone]')].map((el) => el.getAttribute('data-zone'));
const type = (value: string) => act(async () => setInputValue(search(), value));
const enter = () =>
  act(async () => {
    search().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });

describe('ZonePicker', () => {
  it('lists every zone, the search field focused', async () => {
    await render();
    expect(zones()).toEqual(NAMES);
    expect(document.activeElement).toBe(search());
    expect(document.querySelector('[role=dialog]')!.getAttribute('aria-label')).toBe('Choose a time zone');
    expect(search().placeholder).toBe('Search time zones');
  });

  it('filters as the owner types', async () => {
    await render();
    await type('new york');
    expect(zones()).toEqual(['America/New_York']);
  });

  it('marks the current zone', async () => {
    localStorage.setItem(ZONE_KEY, 'Europe/Paris');
    await render();
    const marked = [...document.querySelectorAll('[data-zone][aria-current="true"]')].map((el) => el.getAttribute('data-zone'));
    expect(marked).toEqual(['Europe/Paris']);
  });

  it('choosing a zone stores it and closes', async () => {
    await render();
    await act(() => (document.querySelector('[data-zone="Asia/Seoul"]') as HTMLElement).click());
    expect(localStorage.getItem(ZONE_KEY)).toBe('Asia/Seoul');
    expect(closed).toBe(1);
  });

  it('choosing America/New_York stores ny and the select lists no IANA duplicate', async () => {
    await render();
    await act(() => (document.querySelector('[data-zone="America/New_York"]') as HTMLElement).click());
    expect(localStorage.getItem(ZONE_KEY)).toBe('ny');
    const options = [...document.querySelectorAll('[data-testid="zoneSelect"] option')].map((o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(['utc', 'local', 'ny', 'pick']);
  });

  it('Enter chooses the first match', async () => {
    await render();
    await type('paris');
    await enter();
    expect(localStorage.getItem(ZONE_KEY)).toBe('Europe/Paris');
    expect(closed).toBe(1);
  });

  it('Enter with no match chooses nothing', async () => {
    await render();
    await type('zzz');
    await enter();
    expect(localStorage.getItem(ZONE_KEY)).toBe('utc');
    expect(closed).toBe(0);
  });

  it('no match says so', async () => {
    await render();
    await type('zzz');
    expect(document.body.textContent).toContain('No time zone matches.');
    expect(zones()).toEqual([]);
  });

  it('with no zone list a typed zone can still be chosen', async () => {
    await render([]);
    await type('Asia/Seoul');
    expect(zones()).toEqual(['Asia/Seoul']);
  });

  it('a typed UTC with no zone list stores utc', async () => {
    localStorage.setItem(ZONE_KEY, 'Europe/Paris');
    await render([]);
    await type('UTC');
    await enter();
    expect(localStorage.getItem(ZONE_KEY)).toBe('utc');
    expect(closed).toBe(1);
  });

  it('closing changes nothing', async () => {
    await render();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(closed).toBe(1);
    expect(localStorage.getItem(ZONE_KEY)).toBe('utc');
  });
});
