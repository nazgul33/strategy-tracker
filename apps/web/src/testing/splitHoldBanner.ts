// The SplitHoldBanner suites' shared harness: the mount, click and typing helpers over a fetch stub, and the
// before/after hooks. React and the banner load inside the function because they have to load after
// GlobalRegistrator.register(); call hooks() inside the suite's describe.
import { afterEach, beforeEach } from 'bun:test';
import type { RunSplitViewDto } from '../api.runsplits.types';
import { inputByTestId, setInputValue } from './dom';
import { installFetchStub, restoreFetch } from './fetchStub';
import type { FetchCalls, Route } from './fetchStub';
import { SPLIT_HELD, splitAnswer } from './runSplits';

export async function splitHoldHarness() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { SplitHoldBanner } = await import('../components/SplitHoldBanner');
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
    container: undefined as unknown as HTMLDivElement,
    root: undefined as unknown as ReturnType<typeof createRoot>,
    calls: undefined as unknown as FetchCalls,
    changed: 0,
    /** GETs of the banner's own read (`/api/runs/7/split`) since the hooks ran. */
    viewGets: 0,
    view: undefined as unknown as Route,
    post: undefined as unknown as Route,
    del: undefined as unknown as Route,
    mount: async (lang?: 'ko', closed = false) => {
      if (lang) localStorage.setItem('st-lang', lang);
      // Keyed and raised in onChanged, as RunDetailPage and VrRunPage do with their panelKey.
      const Host = ({ closed }: { closed: boolean }) => {
        const [key, setKey] = React.useState(0);
        return d(SplitHoldBanner, {
          key,
          runId: 7,
          closed,
          onChanged: async () => {
            h.changed += 1;
            setKey((k) => k + 1);
          },
        });
      };
      await act(async () => h.root.render(d(LangProvider, null, d(Host, { closed }))));
      await flush();
    },
    remount: async () => {
      await act(async () => h.root.unmount());
      h.root = createRoot(h.container);
    },
    byId: (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null,
    click: async (id: string) => {
      const el = h.byId(id);
      if (!el) throw new Error(`[${id}] not found`);
      await act(async () => el.click());
      await flush();
    },
    type: (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value)),
    setView: (json: RunSplitViewDto) => {
      h.view.json = json;
    },
    blur: (id: string) => act(async () => void inputByTestId(id).dispatchEvent(new FocusEvent('focusout', { bubbles: true }))),
    posts: () => h.calls.filter((c) => c.method === 'POST'),
    hooks() {
      beforeEach(() => {
        h.view = { url: '/api/runs/7/split', json: SPLIT_HELD };
        h.post = { method: 'POST', url: '/api/runs/7/split-answers', status: 201, json: { answer: splitAnswer({ runId: 7 }) } };
        h.del = { method: 'DELETE', url: '/api/runs/7/split-answers/3', status: 204, json: {} };
        h.calls = installFetchStub([h.post, h.del, h.view]);
        h.changed = 0;
        h.viewGets = 0;
        const inner = globalThis.fetch;
        globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
          if ((init?.method ?? 'GET').toUpperCase() === 'GET' && String(input).endsWith('/api/runs/7/split')) h.viewGets += 1;
          return inner(input, init);
        }) as typeof fetch;
        localStorage.removeItem('st-lang');
        h.container = document.createElement('div');
        document.body.appendChild(h.container);
        h.root = createRoot(h.container);
      });

      afterEach(() => {
        act(() => h.root.unmount());
        h.container.remove();
        restoreFetch();
        localStorage.removeItem('st-lang');
      });
    },
  };
  return h;
}

export const HELD_TEXT =
  'The split calendar lists a 1-for-10 split on 2026-12-08; the price provider has not reported it yet. No orders are planned for this run until you answer.';
export const PREFILL_TEXT = 'Shares after: 4 (from 45). Cash in lieu: $25.00, estimated from the last close.';
