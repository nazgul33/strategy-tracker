// The SplitHoldBanner suites' shared harness: the mount, click and typing helpers over a fetch stub, and the
// before/after hooks. React and the banner load inside the function because they have to load after
// GlobalRegistrator.register(); call hooks() inside the suite's describe.
import { afterEach, beforeEach } from 'bun:test';
import type { RunDto } from '../api';
import type { RunSplitViewDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import type { SplitNote } from '../components/TodayAnswerNote';
import { byId, inputByTestId, setInputValue } from './dom';
import { installFetchStub, restoreFetch } from './fetchStub';
import { flush } from './flush';
import type { FetchCalls, Route } from './fetchStub';
import { SPLIT_HELD, splitAnswer } from './runSplits';

export async function splitHoldHarness() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { SplitHoldBanner } = await import('../components/SplitHoldBanner');
  const { RunSplitNote } = await import('../components/TodayAnswerNote');
  const { LangProvider } = await import('../i18n');
  const d = React.createElement;

  const h = {
    container: undefined as unknown as HTMLDivElement,
    root: undefined as unknown as ReturnType<typeof createRoot>,
    calls: undefined as unknown as FetchCalls,
    changed: 0,
    /** The run as the page has it; set it before `mount`. */
    run: undefined as unknown as Pick<RunDto, 'ticker' | 'status' | 'pauseCause'>,
    resumed: 0,
    /** The run as the page's re-read after an answer has it; the page has `run` until then. */
    reread: undefined as Pick<RunDto, 'ticker' | 'status' | 'pauseCause'> | undefined,
    /** The open split as the page's own read has it. */
    splitHold: undefined as OpenSplitDto | undefined,
    /** GETs of the banner's own read (`/api/runs/7/split`) since the hooks ran. */
    viewGets: 0,
    view: undefined as unknown as Route,
    post: undefined as unknown as Route,
    del: undefined as unknown as Route,
    mount: async (lang?: 'ko', closed = false) => {
      if (lang) localStorage.setItem('st-lang', lang);
      // Keyed and raised in onChanged, and the note held outside the banner, as MrRunPage and VrRunPage do.
      const Host = ({ closed }: { closed: boolean }) => {
        const [key, setKey] = React.useState(0);
        const [note, setNote] = React.useState<SplitNote | null>(null);
        return d(
          React.Fragment,
          null,
          d(RunSplitNote, { note, run: h.run }),
          d(SplitHoldBanner, {
            key,
            runId: 7,
            run: h.run,
            splitHold: h.splitHold,
            closed,
            onNote: setNote,
            onResume: async () => void (h.resumed += 1),
            onChanged: async () => {
              h.changed += 1;
              h.run = h.reread ?? h.run;
              setKey((k) => k + 1);
            },
          }),
        );
      };
      await act(async () => h.root.render(d(LangProvider, null, d(Host, { closed }))));
      await flush();
    },
    remount: async () => {
      await act(async () => h.root.unmount());
      h.root = createRoot(h.container);
    },
    byId,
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
        h.post = { method: 'POST', url: '/api/runs/7/split-answers', status: 201, json: { answer: splitAnswer({ runId: 7 }), today: { kind: 'sent', same: false } } };
        h.del = { method: 'DELETE', url: '/api/runs/7/split-answers/3', status: 200, json: { shares: 45 } };
        h.calls = installFetchStub([h.post, h.del, h.view]);
        h.changed = 0;
        h.resumed = 0;
        h.splitHold = undefined;
        h.reread = undefined;
        h.run = { ticker: 'SOXL', status: 'paused', pauseCause: 'split' };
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

export const HELD_TEXT = 'The split calendar lists a split of SOXL, 1 for 10, on 2026-12-08.';
export const PREFILL_TEXT = 'Shares after: 4 (from 45). Cash in lieu: $25.00, estimated from the last close.';
