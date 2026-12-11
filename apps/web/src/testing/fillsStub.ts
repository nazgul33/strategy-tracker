import type { act as ReactAct } from 'react';
import { installFetchStub } from './fetchStub';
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
  // The tests set failDelete and delDelta; the DELETE route reads them through getters on every request.
  const st = { calls: [] as FetchCall[], failDelete: false, failCode: 'not-last', delDelta: 0 /* deltaCents returned by the DELETE stub */ };

  function stubFetch() {
    st.calls = [];
    st.failDelete = false;
    st.failCode = 'not-last';
    st.delDelta = 0;
    // The DELETE route reads the flags through getters, which the helper
    // re-evaluates on every request — same semantics as the old closures.
    stub = installFetchStub([
      { url: '/api/runs/7/fills', json: FILLS },
      {
        method: 'DELETE',
        url: '/api/runs/',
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
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    // Mirror the helper's recorded non-GET calls into the local shape.
    st.calls = stub.map((c) => ({ method: c.method, url: c.url, body: c.body as Record<string, unknown> }));
  }

  function button(text: string): HTMLButtonElement {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  }

  async function click(el: Element) {
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    await flush();
  }

  return { st, stubFetch, flush, button, click };
}
