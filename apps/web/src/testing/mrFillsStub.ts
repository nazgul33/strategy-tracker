import type { act as ReactAct } from 'react';
import { buttonByText, byId } from './dom';
import { installFetchStub } from './fetchStub';
import { flush as flushActs } from './flush';
import type { FetchCalls } from './fetchStub';

// FillsDto wire shape (price = myriadths string, fee = cents); the server lists
// fills id-ascending, so the deletable set is the newest row of each bucket —
// here {1, 3}: id 3 is bucket 0's last fill, id 1 is bucket 1's last fill.
export const FILLS = [
  {
    id: 1,
    runId: 7,
    ticker: 'QQQ',
    side: 'buy' as const,
    bucketIdx: 1,
    shares: 4,
    price: '3000000',
    fee: 90,
    source: 'manual' as const,
    filledOn: '2026-11-10',
    createdAt: '2026-11-10T15:30:00Z',
  },
  {
    id: 2,
    runId: 7,
    ticker: 'QQQ',
    side: 'buy' as const,
    bucketIdx: 0,
    shares: 10,
    price: '3402300',
    fee: 102,
    source: 'capture' as const,
    filledOn: '2026-11-11',
    createdAt: '2026-11-11T15:30:00Z',
  },
  {
    id: 3,
    runId: 7,
    ticker: 'QQQ',
    side: 'sell' as const,
    bucketIdx: 0,
    shares: 20,
    price: '3500000',
    fee: 105,
    source: 'manual' as const,
    filledOn: '2026-11-12',
    createdAt: '2026-11-12T15:30:00Z',
  },
];

interface FetchCall {
  method: string;
  url: string;
  body: Record<string, unknown>;
}

/** The FILLS stub and the helpers that read its recorded calls. `act` comes from the test's dynamic react import. */
export function fillsStubKit(act: typeof ReactAct) {
  let stub: FetchCalls;
  // The tests set failDelete, delDelta and fills; the routes read them through getters on every request.
  const st = {
    calls: [] as FetchCall[],
    failDelete: false,
    failCode: 'not-last',
    delDelta: 0 /* deltaCents returned by the DELETE stub */,
    fills: FILLS as readonly unknown[] /* what the list answers */,
    reads: 0 /* how often the list was read */,
    failList: false /* the list answers 500 */,
  };

  function stubFetch() {
    st.calls = [];
    st.failDelete = false;
    st.failCode = 'not-last';
    st.delDelta = 0;
    st.fills = FILLS;
    st.reads = 0;
    st.failList = false;
    // The DELETE route reads the flags through getters, which the helper
    // re-evaluates on every request — same semantics as the old closures.
    stub = installFetchStub([
      {
        url: '/api/mr/runs/7/fills',
        get status() {
          return st.failList ? 500 : 200;
        },
        get json() {
          st.reads += 1;
          return st.fills;
        },
      },
      {
        method: 'DELETE',
        url: '/api/mr/runs/',
        get status() {
          return st.failDelete ? 422 : 200;
        },
        get json() {
          return st.failDelete ? { error: st.failCode } : { ok: true, deletedFillId: 3, deltaCents: st.delDelta };
        },
      },
      { method: 'PUT', url: '', json: { ok: true } },
    ]);
  }

  async function flush() {
    await flushActs();
    // Mirror the helper's recorded non-GET calls into the local shape.
    st.calls = (stub ?? []).map((c) => ({ method: c.method, url: c.url, body: c.body as Record<string, unknown> }));
  }

  async function click(el: Element) {
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    await flush();
  }

  // A test with its own fetch stub uses these two as well: neither records nor waits for a request.
  async function openAllDays() {
    const all = byId('mrDaysAll');
    if (all?.textContent === 'Open all') await act(async () => all.click());
  }

  async function menu(fillId: number) {
    await act(async () => document.getElementById(`fillMenu-${fillId}`)!.click());
  }

  return { st, stubFetch, flush, button: buttonByText, click, openAllDays, menu };
}
