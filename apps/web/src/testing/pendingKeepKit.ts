import type { act as ReactAct } from 'react';
import type * as ReactNs from 'react';
import type { createRoot as CreateRoot } from 'react-dom/client';
import type { PendingFillDto } from '../api.types';
import { setInputValue } from './dom';
import { installFetchStub } from './fetchStub';

export type Route = Parameters<typeof installFetchStub>[0][number];

export interface PendingKeepDeps {
  React: typeof ReactNs;
  act: typeof ReactAct;
  createRoot: typeof CreateRoot;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  PendingTable: ReactNs.ComponentType<any>;
  useT: () => (key: string) => string;
  /** The container the test last rendered into; the helpers read it on every call. */
  getContainer: () => HTMLElement;
}

/** The helpers of the keep tests: render the pending table, click through it, stub the backend. */
export function pendingKeepKit({ React, act, createRoot, PendingTable, useT, getContainer }: PendingKeepDeps) {
    const roots: ReturnType<typeof createRoot>[] = [];

    // No provider wrapper (as in PendingTable.test.tsx): the catalog defaults to English.
    const host = React.createElement.bind(null) as unknown as (
      type: string | React.ComponentType<Record<string, unknown>>,
      props?: Record<string, unknown> | null,
      ...children: React.ReactNode[]
    ) => React.ReactElement;
    function t(key: string) {
      let out = '';
      function Probe() {
        const tt = useT();
        out = tt(key);
        return null;
      }
      const r = createRoot(document.createElement('div'));
      roots.push(r);
      act(() => r.render(host(Probe)));
      act(() => r.unmount());
      return out;
    }

    const flush = () =>
      act(async () => {
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });

    function render() {
      const el = document.createElement('div');
      document.body.appendChild(el);
      const root = createRoot(el);
      roots.push(root);
      act(() => root.render(host(PendingTable, { runId: 7 })));
      return el;
    }

    let container: HTMLElement = document.createElement('div');
    const btn = (text: string, root: ParentNode = getContainer()) =>
      Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;

    async function click(el: HTMLElement) {
      await act(async () => {
        el.click();
      });
      await flush();
    }
    // Happy-dom clicks do not move focus, so a keyboard-style press focuses first.
    async function pressByKeyboard(el: HTMLElement) {
      await act(async () => {
        el.focus();
      });
      await click(el);
    }
    const clickNamed = (label: string) => click(btn(label));
    async function typeField(label: string, value: string) {
      const el = getContainer().querySelector(
        `tbody tr:nth-child(1) input[aria-label="${label}"]`,
      ) as HTMLInputElement;
      await act(async () => setInputValue(el, value));
    }
    const editQty = (value: string) => typeField(t('pendingColQty'), value);
    async function confirmKeeping(label: string) {
      await clickNamed(t('pendingConfirm'));
      await clickNamed(label);
    }

    function backend(state: { rows: PendingFillDto[] }, posts: Route[]) {
      const calls = installFetchStub([
        ...posts,
        {
          url: '/api/pending',
          method: 'GET',
          get json() {
            return state.rows;
          },
        },
      ]);
      return { posts: (url: string) => calls.filter((c) => c.url.includes(url)) };
    }

  return { roots, t, render, btn, click, pressByKeyboard, clickNamed, typeField, editQty, confirmKeeping, backend, flush };
}
