// The SystemNotices suites' shared harness: the two notification pages, the DOM readers and the render and click
// helpers. React and SystemNotices load inside the function because they have to load after
// GlobalRegistrator.register(); call hooks() inside the suite's file.
import { afterEach, beforeEach } from 'bun:test';
import { installFetchStub, restoreFetch } from './fetchStub';

export const PAGE1 = {
  nextBefore: 9,
  entries: [
    { id: 12, runId: 3, ticker: 'NVDA', text: 'Growth  NVDA\nTrade date: 2026-11-20\nBuy 2 @ $170.00', sentAt: '2026-11-20T12:30:00.000Z', chatIds: ['42', '43'] },
    { id: 10, runId: null, ticker: null, text: 'Calendar conflict — local and remote calendars disagree.\nNo orders today, please check manually', sentAt: '2026-11-20T12:30:00.000Z', chatIds: ['web', '42'] },
    { id: 9, runId: 8, ticker: null, text: '\n  orphan  \nsecond line', sentAt: '2026-11-19T12:30:00.000Z', chatIds: ['42'] },
  ],
};
export const PAGE2 = {
  nextBefore: null,
  entries: [
    { id: 4, runId: null, ticker: null, text: '16:05 fill capture reminder', sentAt: '2026-11-18T21:05:00.000Z', chatIds: ['42'] },
  ],
};
// The cursor route comes first: the stub matches by substring in declaration order.
const older = { url: '/api/notifications?before=9', status: 200, json: PAGE2 as unknown };
const first = { url: '/api/notifications', status: 200, json: PAGE1 as unknown };

export async function systemNoticesHarness() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { SystemNotices } = await import('../components/SystemNotices');
  const { LangProvider } = await import('../i18n');
  const d = React.createElement;

  async function flush() {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  const h = {
    older,
    first,
    container: undefined as unknown as HTMLElement,
    root: undefined as unknown as ReturnType<typeof createRoot>,
    cells: (n: number) => [...h.container.querySelectorAll(`tbody tr td:nth-child(${n})`)].map((el) => el.textContent ?? ''),
    previews: () =>
      [...h.container.querySelectorAll('tbody tr td:nth-child(3) > a, tbody tr td:nth-child(3) > button')].map((el) => el.textContent ?? ''),
    buttonByText: (text: string) =>
      [...h.container.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined,
    render: async () => {
      h.root = createRoot(h.container);
      await act(async () => h.root.render(d(LangProvider, null, d(SystemNotices))));
      await flush();
    },
    click: async (el: Element | undefined | null) => {
      await act(async () => {
        (el as HTMLElement).click();
      });
      await flush();
    },
    hooks() {
      beforeEach(() => {
        older.status = 200;
        older.json = PAGE2;
        first.status = 200;
        first.json = PAGE1;
        installFetchStub([older, first]);
        h.container = document.createElement('div');
        document.body.appendChild(h.container);
        localStorage.removeItem('st-lang');
      });

      afterEach(() => {
        if (h.root) act(() => h.root.unmount());
        h.container.remove();
        restoreFetch();
        localStorage.removeItem('st-lang');
      });
    },
  };
  return h;
}
