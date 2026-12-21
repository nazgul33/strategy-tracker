import { describe, expect, test } from 'bun:test';
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route';
import { PNG_B64, activeRun, makeCaptureFakes, staticVision, visionFetch } from './wire-capture-fakes';

// The fake vision always reads one NVDA buy. Run 12 is an account run (Meritz); run 13 is an mPOP run.
function routing(opts: { withMap: boolean; runs: ReturnType<typeof activeRun>[] }) {
  const fakes = makeCaptureFakes({ runs: opts.runs });
  let visionCalls = 0;
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    visionCalls++;
    return visionFetch(...args);
  }) as unknown as typeof fetch;
  let reads = 0;
  const runBrokerRepo = { accountRuns: async () => { reads++; return new Map([[12, 'meritz']]); } };
  const route = makeCaptureRouting({
    maskScreenshots: false,
    repos: opts.withMap ? { ...fakes.repos, runBrokerRepo } : fakes.repos,
    getVision: staticVision(),
    today: () => '2026-11-10',
    fetchImpl,
  });
  const events: CaptureEvent[] = [];
  const image = { base64: PNG_B64, mime: 'image/png' };
  const emit = async (e: CaptureEvent) => { events.push(e); };
  return {
    ...fakes, events, visionCalls: () => visionCalls, reads: () => reads,
    pin: (id: number) => route({ image, pinnedRunId: id }, emit),
    scope: () => route({ image, pinnedRunId: null, strategy: 'mr' }, emit),
  };
}

describe('screenshots are off for account runs', () => {
  test('a pinned photo of an account run is refused before the vision call', async () => {
    const r = routing({ withMap: true, runs: [activeRun(12, 'NVDA')] });
    await r.pin(12);
    expect(r.events).toEqual([{ type: 'account-run', runId: 12, ticker: 'NVDA', platform: 'meritz' }]);
    expect(r.visionCalls()).toBe(0);
    expect(r.captures.length).toBe(0);
    expect(r.pending.length).toBe(0);
  });

  test('a closed account run is still answered run-closed', async () => {
    const r = routing({ withMap: true, runs: [{ ...activeRun(12, 'NVDA'), status: 'closed' }] });
    await r.pin(12);
    expect(r.events).toEqual([{ type: 'run-closed', runId: 12, ticker: 'NVDA' }]);
  });

  test('a scoped photo never lands on an account run', async () => {
    const only = routing({ withMap: true, runs: [activeRun(12, 'NVDA')] });
    await only.scope();
    expect(only.events).toEqual([{ type: 'no-run', ticker: 'NVDA', strategy: 'mr' }]);

    const both = routing({ withMap: true, runs: [activeRun(12, 'NVDA'), activeRun(13, 'NVDA')] });
    await both.scope();
    expect(both.events.map((e) => e.type)).toEqual(['outcome']);
    expect(both.events[0]).toMatchObject({ runId: 13, ticker: 'NVDA' });
  });

  test('with no runBrokerRepo the routing is unchanged', async () => {
    const pinned = routing({ withMap: false, runs: [activeRun(12, 'NVDA')] });
    await pinned.pin(12);
    expect(pinned.events.map((e) => e.type)).toEqual(['outcome']);
    expect(pinned.visionCalls()).toBe(1);
    expect(pinned.reads()).toBe(0);

    const scoped = routing({ withMap: false, runs: [activeRun(12, 'NVDA')] });
    await scoped.scope();
    expect(scoped.events.map((e) => e.type)).toEqual(['outcome']);
  });
});
