// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import type { IbCycleEndDto } from '../../api.ib.types';
import { CYCLE_END } from '../../testing/ibCycleEnd';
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

const SAME_DAY = 'Book every other fill of 2026-12-09 before you accept: once cycle 2 has ended, no fill of 2026-12-09 or earlier can be added.';
const LEAVES =
  'Orders were sent for 2026-12-11, 2026-12-14 for cycle 2, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the Pending tab.';

describe('the same-day and leaves lines of IbCycleEndDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (end: IbCycleEndDto) => {
    await act(async () => root.render(d(IbCycleEndDialog, { end, onAccept: () => {}, onCancel: () => {} })));
    await h.flush();
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('the same-day line names the trading day before the end (the end is 2026-12-10), with no leaves line for leaves: []', async () => {
    await mount({ ...CYCLE_END, leaves: [] });
    expect(byId('ibCycleEndSameDay')!.textContent).toBe(SAME_DAY);
    expect(byId('ibCycleEndLeaves')).toBeNull();
  });

  it('the same-day line steps over a weekend', async () => {
    await mount({ ...CYCLE_END, endsOn: '2026-12-14', leaves: [] });
    expect(byId('ibCycleEndSameDay')!.textContent).toContain('2026-12-11');
  });

  it('the leaves line lists the days orders were sent past the end, and comes before the same-day line', async () => {
    await mount({ ...CYCLE_END, leaves: ['2026-12-11', '2026-12-14'] });
    const leaves = byId('ibCycleEndLeaves')!;
    expect(leaves.textContent).toBe(LEAVES);
    expect(leaves.compareDocumentPosition(byId('ibCycleEndSameDay')!) & 4).toBe(4);
  });
});
