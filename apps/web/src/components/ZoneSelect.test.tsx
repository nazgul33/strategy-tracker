import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { LangProvider } = await import('../i18n');
const { DisplayZoneProvider, useStamp } = await import('../displayZone');
const { ZONE_KEY } = await import('../zone');
const { ZoneSelect } = await import('./ZoneSelect');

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
  localStorage.removeItem('st-lang');
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(ZONE_KEY);
  localStorage.removeItem('st-lang');
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

function Probe() {
  const stamp = useStamp();
  return d('span', { 'data-probe': '' }, stamp('2026-12-11 23:03:02'));
}

function render(onChoose: () => void = () => undefined) {
  root = createRoot(container);
  return act(() =>
    root.render(
      d(
        LangProvider,
        null,
        d(
          DisplayZoneProvider,
          null,
          d(ZoneSelect, { onChoose, local: 'Europe/Paris', at: new Date('2026-12-12T10:00:00Z') }),
          d(Probe),
        ),
      ),
    ),
  );
}

const select = () => container.querySelector('[data-testid="zoneSelect"]') as HTMLSelectElement;
const values = () => [...select().options].map((o) => o.value);
const texts = () => [...select().options].map((o) => o.text);
const probe = () => container.querySelector('[data-probe]')!.textContent;

function choose(value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
  return act(() => {
    setter.call(select(), value);
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('ZoneSelect', () => {
  it('names the current zone, UTC by default', async () => {
    await render();
    expect(select().value).toBe('utc');
    expect(texts()).toEqual(['UTC', 'Local · CET', 'New York', 'Choose a zone…']);
  });

  it('a chosen zone is its own option', async () => {
    localStorage.setItem(ZONE_KEY, 'Asia/Seoul');
    await render();
    expect(values()).toEqual(['utc', 'local', 'ny', 'Asia/Seoul', 'pick']);
    expect(select().value).toBe('Asia/Seoul');
  });

  it('choosing New York stores ny and re-renders a stamp on screen', async () => {
    await render();
    expect(probe()).toBe('2026-12-11 23:03');
    await choose('ny');
    expect(probe()).toBe('2026-12-11 18:03');
    expect(localStorage.getItem(ZONE_KEY)).toBe('ny');
  });

  it('Choose a zone… asks for the picker and leaves the setting', async () => {
    let asked = 0;
    await render(() => {
      asked += 1;
    });
    await choose('pick');
    expect(asked).toBe(1);
    expect(select().value).toBe('utc');
    expect(localStorage.getItem(ZONE_KEY)).toBe('utc');
  });

  it('Korean labels, the same codes', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    expect(texts()).toEqual(['UTC', '현지 시간 · CET', '뉴욕', '시간대 선택…']);
  });
});
