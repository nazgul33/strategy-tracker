import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, elementByTestId } from '../../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrDayHeaderRow, MrDaysAllButton, MrDaysPager, useDayFold } = await import('./DayGroups');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Host({ dates }: { dates: string[] }) {
  const fold = useDayFold(dates);
  const shown = dates.slice(0, fold.shown);
  return d(
    'div',
    null,
    d(
      'table',
      null,
      d(
        'tbody',
        null,
        shown.map((date) =>
          d(MrDayHeaderRow, { key: date, date, open: fold.isOpen(date), onToggle: () => fold.toggle(date), colSpan: 3, summary: 'two things' }),
        ),
      ),
    ),
    d(MrDaysAllButton, { fold, shownDates: shown }),
    d(MrDaysPager, { fold, all: dates.length }),
  );
}

/** `n` dates of December 2026, newest first. */
const december = (n: number) => Array.from({ length: n }, (_, i) => `2026-12-${String(n - i).padStart(2, '0')}`);

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('day groups', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = async (dates: string[]) => {
    await act(async () => root.render(d(Host, { dates })));
  };
  const click = async (testId: string) => {
    await act(async () => (elementByTestId(testId) as HTMLButtonElement).click());
  };
  const headers = () => [...container.querySelectorAll<HTMLButtonElement>('th button')];
  const open = () =>
    headers()
      .filter((b) => b.getAttribute('aria-expanded') === 'true')
      .map((b) => b.dataset.testid!.replace('mrDay-', ''));

  it('a day line is a button over the columns with the date and the summary', async () => {
    await render(['2026-12-28']);
    const line = elementByTestId('mrDay-2026-12-28');
    expect(line.textContent).toContain('2026-12-28 · two things');
    expect(line.closest('th')!.getAttribute('colspan')).toBe('3');
    expect(line.closest('th')!.getAttribute('scope')).toBe('rowgroup');
  });

  it("the day line's button takes the line's whole height", async () => {
    await render(['2026-12-28']);
    const line = elementByTestId('mrDay-2026-12-28');
    expect(line.className.split(' ')).toContain('py-1.5');
    // py-0, not just no padding class: the browser's own 1px on a cell would make the line taller.
    expect(line.closest('th')!.className.split(' ').filter((c) => c.startsWith('py-'))).toEqual(['py-0']);
  });

  it('opens the newest day on arrival', async () => {
    await render([]);
    await render(['2026-12-28', '2026-12-24']);
    expect(open()).toEqual(['2026-12-28']);
  });

  it('keeps what is open when the dates are read again', async () => {
    await render(['2026-12-28', '2026-12-24']);
    await click('mrDay-2026-12-24');
    await render(['2026-12-28', '2026-12-24']);
    expect(open()).toEqual(['2026-12-28', '2026-12-24']);
  });

  it('opens a day newer than any seen before', async () => {
    await render(['2026-12-28', '2026-12-24']);
    await click('mrDay-2026-12-28');
    await click('mrDay-2026-12-24');
    await render(['2026-12-29', '2026-12-28', '2026-12-24']);
    expect(open()).toEqual(['2026-12-29', '2026-12-24']);
  });

  it('does not open an older day that appears', async () => {
    await render(['2026-12-28']);
    await render(['2026-12-28', '2026-12-24']);
    expect(open()).toEqual(['2026-12-28']);
  });

  it('showMore adds ten', async () => {
    await render(december(25));
    expect(headers().length).toBe(10);
    expect(byId('mrDaysMore')!.textContent).toBe('Show 10 more days');
    expect(container.textContent).toContain('10 of 25 days');
    await click('mrDaysMore');
    expect(headers().length).toBe(20);
    expect(container.textContent).toContain('20 of 25 days');
    await click('mrDaysMore');
    expect(headers().length).toBe(25);
    expect(byId('mrDaysMore')).toBeNull();
    expect(container.textContent).not.toContain('of 25 days');
  });

  it('setAll(dates, true) opens all, setAll(dates, false) folds all', async () => {
    await render(december(3));
    expect(byId('mrDaysAll')!.textContent).toBe('Open all');
    await click('mrDaysAll');
    expect(open()).toEqual(december(3));
    expect(byId('mrDaysAll')!.textContent).toBe('Fold all');
    await click('mrDaysAll');
    expect(open()).toEqual([]);
    expect(byId('mrDaysAll')!.textContent).toBe('Open all');
  });

  it('reads "Open all", not "Fold all", with no day to fold', async () => {
    await render([]);
    expect(byId('mrDaysAll')!.textContent).toBe('Open all');
  });

  it('"Open all" opens the days shown, not the ones still to be shown', async () => {
    await render(december(12));
    await click('mrDaysAll');
    await click('mrDaysMore');
    expect(open()).toEqual(december(12).slice(0, 10));
    expect(byId('mrDaysAll')!.textContent).toBe('Open all');
  });
});
