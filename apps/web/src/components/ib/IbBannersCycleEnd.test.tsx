// The correction and split callers (the two dialogs, the three banners and the Corrections tab): a write that would end the cycle asks first
// (409 `ib-cycle-ends`), and Accept sends the request again with acceptCycleEnd. Cancel is proved once per place that reads a cancelled write:
// the split banner's send, the hold banner's "No split", IbSplitDialog and IbManualDialog.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedSplitDto, IbExpectedSplitDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitBanner } = await import('./IbSplitBanner');
const { IbHoldBanner } = await import('./IbHoldBanner');
const { IbExpectedSplitBanner } = await import('./IbExpectedSplitBanner');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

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

const DAY = '2026-12-08';
const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 2, denominator: 1, ratioText: '2 : 1' };
const HELD = { ...IB_RUN, status: 'paused' as const, holdReason: 'split-suspected' as const };
const CORRECTIONS = '/api/ib/runs/5/corrections';
const SPLITS = '/api/ib/runs/5/splits';
const OWNER_SPLIT: IbAssumedSplitDto = { ...IB_ASSUMED_SPLIT, source: 'owner' };

interface Scenario {
  name: string;
  url: string;
  /** The route's method; POST unless it says so. */
  method?: 'DELETE';
  /** Cancel at the warning is checked here too. */
  cancels?: true;
  render: (changed: () => Promise<void>) => ReturnType<typeof d>;
  /** Presses what sends the request (the dialogs' Save, the question's Confirm, a banner button). */
  trigger: () => Promise<void>;
}

const saveSplit = async () => {
  await h.type('ibSplitNum', '2');
  await h.type('ibSplitDen', '1');
  await h.click('Save');
};
const saveManual = async () => {
  await h.type('ibManualShares', '16');
  await h.type('ibManualAvg', '30.43');
  await h.click('Save');
};

const SCENARIOS: Scenario[] = [
  {
    name: 'IbSplitBanner "Remove this split"',
    cancels: true,
    url: `${SPLITS}/${DAY}`,
    method: 'DELETE',
    render: (changed) => d(IbSplitBanner, { runId: 5, splits: [OWNER_SPLIT], today: '2026-12-09', onChanged: changed }),
    trigger: async () => {
      await h.clickId(`ibSplitRemove-${DAY}`);
      await h.click('Confirm');
    },
  },
  {
    name: 'IbSplitBanner "Split as assumed"',
    url: CORRECTIONS,
    render: (changed) => d(IbSplitBanner, { runId: 5, splits: [IB_ASSUMED_SPLIT], today: '2026-12-09', onChanged: changed }),
    trigger: () => h.clickId(`ibSplitAsAssumed-${DAY}`),
  },
  {
    name: 'IbSplitBanner "No split"',
    url: CORRECTIONS,
    render: (changed) => d(IbSplitBanner, { runId: 5, splits: [IB_ASSUMED_SPLIT], today: '2026-12-09', onChanged: changed }),
    trigger: async () => {
      await h.clickId(`ibSplitNo-${DAY}`);
      await h.click('Confirm');
    },
  },
  {
    name: 'IbSplitBanner "Fix shares and price" (IbManualDialog)',
    cancels: true,
    url: CORRECTIONS,
    render: (changed) => d(IbSplitBanner, { runId: 5, splits: [IB_ASSUMED_SPLIT], today: '2026-12-09', onChanged: changed }),
    trigger: async () => {
      await h.clickId(`ibSplitFix-${DAY}`);
      await saveManual();
    },
  },
  {
    name: 'IbHoldBanner "No split"',
    cancels: true,
    url: CORRECTIONS,
    render: (changed) => d(IbHoldBanner, { run: HELD, hold: IB_SPLIT_HOLD, today: '2026-12-08', onChanged: changed }),
    trigger: async () => {
      await h.click('No split');
      await h.click('Confirm');
    },
  },
  {
    name: 'IbHoldBanner "Enter split ratio" (IbSplitDialog)',
    cancels: true,
    url: SPLITS,
    render: (changed) => d(IbHoldBanner, { run: HELD, hold: IB_SPLIT_HOLD, today: '2026-12-08', onChanged: changed }),
    trigger: async () => {
      await h.click('Enter split ratio');
      await saveSplit();
    },
  },
  {
    name: 'IbExpectedSplitBanner "Enter the split" (IbSplitDialog)',
    url: SPLITS,
    render: (changed) => d(IbExpectedSplitBanner, { runId: 5, today: '2026-12-08', expected: EXPECTED, onChanged: changed }),
    trigger: async () => {
      await h.click('Enter the split');
      await h.click('Save');
    },
  },
  {
    name: 'IbExpectedSplitBanner "Fix shares and price" (IbManualDialog)',
    url: CORRECTIONS,
    render: (changed) => d(IbExpectedSplitBanner, { runId: 5, today: '2026-12-08', expected: EXPECTED, onChanged: changed }),
    trigger: async () => {
      await h.click('Fix shares and price');
      await saveManual();
    },
  },
  {
    name: 'IbCorrectionsPanel "Enter a split" (IbSplitDialog)',
    url: SPLITS,
    render: (changed) =>
      d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', cashAdjustable: false, cycleStart: '2026-12-01', onChanged: changed }),
    trigger: async () => {
      await h.clickId('ibCorrSplit');
      await saveSplit();
    },
  },
];

describe('correction and split callers: cycle end', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  const write = { status: 409, json: CYCLE_ENDS_BODY as unknown };

  const warning = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const body = (i: number) => calls[i]!.body as Record<string, unknown>;
  const mount = async (s: Scenario) => {
    await act(async () => root.render(s.render(async () => void (changed += 1))));
    await h.flush();
  };

  beforeEach(() => {
    write.status = 409;
    write.json = CYCLE_ENDS_BODY;
    changed = 0;
    // `status` and `json` are read on every request, so a test changes the answer mid-way through `write`.
    const answering = (url: string, method: 'POST' | 'DELETE' = 'POST') => ({
      method,
      url,
      get status() {
        return write.status;
      },
      get json() {
        return write.json;
      },
    });
    calls = installFetchStub([{ method: 'GET', url: '/corrections', json: [] }, answering(CORRECTIONS), answering(SPLITS), answering(`${SPLITS}/${DAY}`, 'DELETE')]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  for (const s of SCENARIOS) {
    it(`${s.name}: a 409 ib-cycle-ends shows the dialog and Accept sends the request again with acceptCycleEnd`, async () => {
      await mount(s);
      await s.trigger();
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(s.url);
      expect(calls[0]!.method).toBe(s.method ?? 'POST');
      expect(body(0).acceptCycleEnd).toBeUndefined();
      expect(warning()!.textContent).toContain(CYCLE_END_TEXT.body);
      expect(changed).toBe(0);
      write.status = 201;
      write.json = { id: 9, applied: true };
      await h.click('Accept');
      expect(calls).toHaveLength(2);
      expect(calls[1]!.url).toBe(s.url);
      expect(calls[1]!.method).toBe(s.method ?? 'POST');
      expect(body(1).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
      expect(warning()).toBeNull();
      expect(changed).toBe(1);
    });

    if (!s.cancels) continue;

    it(`${s.name}: Cancel at the warning writes nothing and reports no change`, async () => {
      await mount(s);
      await s.trigger();
      await h.click('Cancel', warning()!);
      expect(calls).toHaveLength(1);
      expect(warning()).toBeNull();
      expect(changed).toBe(0);
    });
  }

  it('a 422 ib-cycle-end-blocked is worded with its days where the refusal of the dialog or the banner is shown', async () => {
    write.status = 422;
    write.json = CYCLE_END_BLOCKED_BODY;
    for (const s of [SCENARIOS[0]!, SCENARIOS[4]!]) {
      await act(async () => root.render(null));
      await mount(s);
      await s.trigger();
      expect(document.querySelector('[role="alert"]')!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
      expect(warning()).toBeNull();
    }
    expect(changed).toBe(0);
  });
});
