// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbCycleEndDto } from '../../api.ib.types';
import { CYCLE_END, CYCLE_END_TEXT } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCycleEndDialog } = await import('./IbCycleEndDialog');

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

describe('IbCycleEndDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let accepted = 0;
  let cancelled = 0;

  const mount = async (end: IbCycleEndDto, busy = false) => {
    await act(async () => root.render(d(IbCycleEndDialog, { end, busy, onAccept: () => (accepted += 1), onCancel: () => (cancelled += 1) })));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const dialog = () => document.querySelector('[role="dialog"]')!;

  beforeEach(() => {
    accepted = 0;
    cancelled = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('lists each day with its fills, "nothing filled" for an empty day, and no list for an empty book', async () => {
    await mount(CYCLE_END);
    expect(dialog().textContent).toContain(CYCLE_END_TEXT.title);
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.booksHead);
    expect([...byId('ibCycleEndBook')!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(CYCLE_END_TEXT.days);

    await mount({ ...CYCLE_END, book: [] });
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(byId('ibCycleEnd')!.textContent).not.toContain(CYCLE_END_TEXT.booksHead);
    expect(byId('ibCycleEndBook')).toBeNull();
  });

  it('has Accept and Cancel, and nothing closes it while it is busy', async () => {
    await mount(CYCLE_END);
    await h.click('Accept');
    expect([accepted, cancelled]).toEqual([1, 0]);
    await h.click('Cancel');
    expect([accepted, cancelled]).toEqual([1, 1]);

    await mount(CYCLE_END, true);
    expect(h.findButton('Cancel')!.disabled).toBe(true);
    expect((byId('ibCycleEndAccept') as HTMLButtonElement).disabled).toBe(true);
  });
});
