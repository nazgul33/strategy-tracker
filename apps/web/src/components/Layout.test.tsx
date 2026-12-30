// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { Layout } = await import('./Layout');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('Layout --topbar-h', () => {
  const real = globalThis.ResizeObserver;
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let height: number;
  let rect: { mockRestore: () => void };

  const variable = () => document.documentElement.style.getPropertyValue('--topbar-h');
  const mount = () => act(() => root.render(d(Layout, { active: 'mr', section: 'runs', children: 'the page' })));
  const resizeWindow = () => act(() => void window.dispatchEvent(new window.Event('resize')));

  beforeEach(() => {
    height = 57.5;
    rect = spyOn(window.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { height: this.tagName === 'HEADER' ? height : 0 } as DOMRect;
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    rect.mockRestore();
    globalThis.ResizeObserver = real;
  });

  it("writes the header's height to --topbar-h", () => {
    const watched: Element[] = [];
    let changed = () => {};
    let disconnected = 0;
    globalThis.ResizeObserver = class {
      constructor(callback: ResizeObserverCallback) {
        changed = () => callback([], this);
      }
      observe(el: Element) {
        watched.push(el);
      }
      unobserve() {}
      disconnect() {
        disconnected += 1;
      }
    };
    mount();
    expect(variable()).toBe('57.5px');
    expect(watched).toEqual([document.querySelector('header')!]);
    height = 93;
    act(() => changed());
    expect(variable()).toBe('93px');
    act(() => root.render(null));
    expect(disconnected).toBe(1);
    expect(variable()).toBe('');
  });

  it('works without ResizeObserver', () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver;
    mount();
    expect(variable()).toBe('57.5px');
    height = 93;
    resizeWindow();
    expect(variable()).toBe('93px');
    act(() => root.render(null));
    expect(variable()).toBe('');
    resizeWindow();
    expect(variable()).toBe('');
  });
});
