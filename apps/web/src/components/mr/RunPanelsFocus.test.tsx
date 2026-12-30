// The Fills tab read again in place when the window is looked at again: a fill booked through Telegram shows, and what is open stays.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, inputByTestId, setInputValue } from '../../testing/dom';
import { restoreFetch } from '../../testing/fetchStub';
import { FILLS, fillsStubKit } from '../../testing/mrFillsStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillsPanel } = await import('./RunPanels');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { st, stubFetch, flush, button, click, menu } = fillsStubKit(act);

const fill = (id: number, filledOn: string, over: Record<string, unknown> = {}) => ({ ...FILLS[1]!, id, filledOn, shares: id, ...over });
const date = (day: number) => `2026-11-${String(day).padStart(2, '0')}`;
/** One fill a day from 2026-11-01, and a second piece of the last day's line. */
const daysOf = (n: number) => [...Array.from({ length: n }, (_, i) => fill(i + 1, date(i + 1))), fill(100, date(n))];

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrFillsPanel when the window is looked at again', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    stubFetch();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const mount = async (fills: readonly unknown[], refreshKey = 0) => {
    st.fills = fills;
    await act(async () => root.render(d(MrFillsPanel, { runId: 7, refreshKey })));
    await flush();
  };
  const press = async (testId: string) => click(byId(testId)!);
  const headers = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="mrDay-"]')];
  const shownDates = () => headers().map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const openDates = () =>
    headers()
      .filter((b) => b.getAttribute('aria-expanded') === 'true')
      .map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const focusWindow = async () => {
    await act(async () => void window.dispatchEvent(new window.Event('focus')));
    await flush();
  };

  it('a fill booked elsewhere shows after the window regains focus, with the folds kept', async () => {
    await mount(daysOf(12));
    await press('mrDaysMore');
    await press(`mrDay-${date(1)}`);
    await press(`fillLine-${date(12)}:0:buy`);
    const table = container.querySelector('table');

    st.fills = [...daysOf(12), fill(101, date(13))];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await gate;
      return stubbed(input, init);
    }) as typeof fetch;
    await focusWindow();
    // While it is read, the list held stays: no spinner in its place.
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.querySelector('table')).toBe(table);
    await act(async () => release());
    await flush();

    expect(st.reads).toBe(2);
    expect(shownDates().length).toBe(13);
    expect(openDates()).toEqual([date(13), date(12), date(1)]);
    expect(byId(`fillLine-${date(12)}:0:buy`)!.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('fillMenu-101')).not.toBeNull();
  });

  it('a menu open when the window is left is closed on return, so the re-read finds none open', async () => {
    await mount(daysOf(3));
    await press(`mrDay-${date(2)}`);
    await menu(2);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => void window.dispatchEvent(new window.Event('blur')));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    st.fills = daysOf(4);
    await focusWindow();

    expect(st.reads).toBe(2);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('a failed re-read keeps the fills and shows the error above them', async () => {
    await mount(daysOf(3));
    await press(`mrDay-${date(2)}`);
    await menu(2);
    st.failList = true;
    await focusWindow();

    const alert = container.querySelector('[role="alert"]')!;
    const table = container.querySelector('table')!;
    expect(alert.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(openDates()).toEqual([date(3), date(2)]);
    expect(document.getElementById('fillEdit-2')).not.toBeNull();

    st.failList = false;
    st.fills = daysOf(4);
    await click(button('Retry'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(shownDates()[0]).toBe(date(4));
  });

  it('a failed re-read after a write outside the panel keeps the fills too', async () => {
    await mount(daysOf(3));
    st.failList = true;
    await mount(daysOf(3), 1);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(shownDates()).toEqual([date(3), date(2), date(1)]);
  });

  it('a failed first load shows the error and Retry alone', async () => {
    st.failList = true;
    await mount(daysOf(3));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    expect(container.textContent).not.toContain('No fills.');

    st.failList = false;
    await click(button('Retry'));
    expect(shownDates()).toEqual([date(3), date(2), date(1)]);
  });

  it('an open Edit dialog survives the re-read, with what was typed', async () => {
    await mount(daysOf(3));
    await press(`mrDay-${date(2)}`);
    await menu(2);
    await click(document.getElementById('fillEdit-2')!);
    const dialog = document.querySelector('[role="dialog"]')!;
    const price = inputByTestId('manualPriceInput');
    await act(async () => setInputValue(price, '12.34'));

    st.fills = daysOf(4);
    await focusWindow();

    expect(st.reads).toBe(2);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(price.value).toBe('12.34');
  });
});
