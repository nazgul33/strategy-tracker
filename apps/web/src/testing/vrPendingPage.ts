// The VR Pending page suites' shared set-up: the mount, the helpers and the hooks. React and the page load
// inside the function because they have to load after GlobalRegistrator.register(); call hooks() inside the
// suite's describe.
import { afterEach, beforeEach } from 'bun:test';
import { installFetchStub, restoreFetch } from './fetchStub';
import type { FetchCalls } from './fetchStub';
import { resetVrPendingRoutes, vrPendingRoutes } from './vrPending';

export async function vrPendingPage() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { VrPendingPage } = await import('../pages/VrPending');
  const d = React.createElement;

  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;

  async function flush() {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  /** Lets a press of the view, its re-read and what follows them run to the end. */
  async function settle() {
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  return {
    act,
    get container() {
      return container;
    },
    get stub() {
      return stub;
    },
    flush,
    settle,
    render: async () => {
      await act(async () => root.render(d(VrPendingPage)));
      await flush();
    },
    click: async (testId: string) => {
      await act(async () => (container.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click());
      await flush();
    },
    byId: (id: string) => container.querySelector(`[data-testid="${id}"]`),
    /** A run's block under the view: its name and its Rejected and Set aside lists. */
    section: (id: number) => container.querySelector(`section[data-testid="vrPendingRun-${id}"]`),
    sectionIds: () => [...container.querySelectorAll('section[data-testid^="vrPendingRun-"]')].map((s) => s.getAttribute('data-testid')),
    headIds: () => [...container.querySelectorAll('[data-testid^="vrReviewRun-"]')].map((s) => s.getAttribute('data-testid')),
    lines: () => [...container.querySelectorAll('[data-testid^="vrReviewLine-"]')].map((el) => el.getAttribute('data-testid')!.split('#')[1]),
    hooks() {
      beforeEach(() => {
        resetVrPendingRoutes();
        stub = installFetchStub(vrPendingRoutes);
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
      });

      afterEach(() => {
        act(() => root.unmount());
        container.remove();
        restoreFetch();
      });
    },
  };
}
