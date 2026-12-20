// The IB Pending tab on its stub routes, for the tests of the two-sided view: it mounts `IbPendingPanel` over a run detail, answers the view and
// the list from the detail's assumed days and the given rows, and records what the tab sends. React and the panel load inside the function
// because they have to load after GlobalRegistrator.register().
import type { IbPendingDto } from '../api.ib.pending.types';
import type { IbRunDetailDto } from '../api.ib.types';
import { elementByTestId, pressAlertOkOver } from './dom';
import { installFetchStub, restoreFetch, type FetchCalls, type Route } from './fetchStub';
import { ibTab, ibTabRoutes, resetIbTab, setIbTab, type IbViewOptions } from './ibPending';
import { vrDialogHelpers } from './vrDialog';

export async function ibReviewTab() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { IbPendingPanel } = await import('../components/ib/IbPendingPanel');
  const h = vrDialogHelpers(act);

  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;
  const state = { calls: [] as unknown as FetchCalls, changed: 0 };

  /** Installs the tab's routes (`more` first, so a test's own route wins) and an empty page. */
  function start(more: Route[] = []): void {
    resetIbTab();
    state.changed = 0;
    state.calls = installFetchStub([...more, ...ibTabRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  function stop(): void {
    if (root !== null) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
    restoreFetch();
  }

  /** Draws the tab over `detail`; the view shows the detail's assumed days and `rows`, unless a test set the routes itself (`rows` null). */
  async function mount(detail: IbRunDetailDto, rows: readonly IbPendingDto[] | null = [], opts: IbViewOptions = {}, refreshKey = 0): Promise<void> {
    if (rows !== null) setIbTab(detail.plan.assumedDays, rows, opts);
    await act(async () => root!.render(React.createElement(IbPendingPanel, { runId: 5, detail, refreshKey, onChanged: () => { state.changed += 1; } })));
    await h.flush();
  }

  const query = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const btn = (id: string): HTMLButtonElement => elementByTestId(id) as HTMLButtonElement;
  const text = (id: string): string | null => elementByTestId(id).textContent;
  /** The box of a side (`L41`, `A0`, `R12`) or of "Nothing filled" (`N`) in the group of `day`. */
  const box = (day: string, key: string): HTMLInputElement => elementByTestId(`ibReviewBox-${day}#${key}`) as HTMLInputElement;
  const ids = (pattern: RegExp): string[] =>
    [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((id) => pattern.test(id));
  /** Clicks as the owner can: an open popup of a press is answered with OK before anything behind it is clicked. */
  const click = async (el: Element): Promise<void> => {
    const ok = pressAlertOkOver(el);
    if (ok !== null) await act(async () => ok.click());
    await act(async () => (el as HTMLElement).click());
  };

  /** "Confirm checked" as the owner does it: press it, read the confirm step, press Confirm, and let the press and its re-read end. */
  async function confirmChecked(): Promise<void> {
    await h.clickId('ibReviewConfirm');
    await h.clickId('confirmCheckedGo');
    await h.settle();
  }

  /** The bodies of the presses sent so far, in order. */
  const presses = (): unknown[] => state.calls.filter((c) => c.url.endsWith('/pending/confirm-checked')).map((c) => c.body);

  return { act, h, state, tab: ibTab, start, stop, mount, query, btn, text, box, ids, click, confirmChecked, presses };
}
