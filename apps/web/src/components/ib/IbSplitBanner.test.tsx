// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedSplitDto, IbSplitBlockDto } from '../../api.ib.types';
import { alertText, byId, inputByTestId } from '../../testing/dom';
import { openSplit } from '../../testing/splitPause';
import type { SplitNote } from '../TodayAnswerNote';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitBanner } = await import('./IbSplitBanner');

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
const CORRECTIONS = '/api/ib/runs/5/corrections';
const OWNER: IbAssumedSplitDto = { ...IB_ASSUMED_SPLIT, source: 'owner' };
const FLAT = { sharesBefore: 0, avgBefore: null, shares: 0, avg: null };
const post = { method: 'POST' as const, url: CORRECTIONS, status: 201, json: { id: 9 } as unknown };
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/splits/', status: 204, json: undefined as unknown };

describe('IbSplitBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let notes: SplitNote[] = [];

  const mount = async (splits: IbAssumedSplitDto[]) => {
    await act(async () => root.render(d(IbSplitBanner, { runId: 5, splits, today: '2026-12-09', onChanged: async () => void (changed += 1), onNote: (n) => void notes.push(n) })));
    await h.flush();
  };
  const text = (date = DAY) => byId(`ibSplitText-${date}`)!.textContent;
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;

  beforeEach(() => {
    post.status = 201;
    post.json = { id: 9 };
    del.status = 204;
    del.json = undefined;
    changed = 0;
    notes = [];
    calls = installFetchStub([post, del]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('renders nothing without splits', async () => {
    await mount([]);
    expect(byId('ibSplitBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('shows the assumed figures', async () => {
    await mount([IB_ASSUMED_SPLIT]);
    expect(byId('ibSplitBanner')!.textContent).toContain('A split is assumed');
    expect(text()).toBe(
      'The price provider reports a 2-for-1 split on 2026-12-08. Until you answer, the run assumes it: 20 shares at $50.00, was 10 at $100.00.',
    );
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Split as assumed', 'Fix shares and price', 'No split']);
  });

  describe('while the run is paused and the banner above owns Resume', () => {
    const KEEPS = 'Resume above goes on with this count and leaves this question open.';
    const ANSWERS = ' "Split as assumed" answers it and resumes the run in one press.';
    const paused = async (splits: IbAssumedSplitDto[], resumeAbove: { answersDay: string | null } | null, block: IbSplitBlockDto | null = null) => {
      await act(async () => root.render(d(IbSplitBanner, { runId: 5, splits, block, today: '2026-12-09', paused: true, resumeAbove, onChanged: async () => {} })));
      await h.flush();
    };
    const said = (date = DAY) => byId(`ibSplitPaused-${date}`)?.textContent;
    const primaries = () => [...container.querySelectorAll('button')].filter((b) => b.className.includes('bg-primary'));

    it('has no primary button, and one again once the run is active', async () => {
      await paused([IB_ASSUMED_SPLIT], { answersDay: DAY });
      expect(primaries()).toHaveLength(0);
      await mount([IB_ASSUMED_SPLIT]);
      expect(primaries().map((b) => b.textContent)).toEqual(['Split as assumed']);
      expect(said()).toBeUndefined();
    });

    it('says that "Split as assumed" resumes the run only where it does', async () => {
      await paused([IB_ASSUMED_SPLIT], { answersDay: DAY });
      expect(said()).toBe(KEEPS + ANSWERS);
      // his own pause, or another day's split is the open one
      for (const answersDay of [null, '2026-12-07']) {
        await paused([IB_ASSUMED_SPLIT], { answersDay });
        expect(said()).toBe(KEEPS);
      }
      // a second assumed split stays open after the first answer
      await paused([IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: '2026-12-09' }], { answersDay: DAY });
      expect([said(), said('2026-12-09')]).toEqual([KEEPS, KEEPS]);
      // there is no "Split as assumed" to press
      await paused([IB_ASSUMED_SPLIT], { answersDay: DAY }, { kind: 'books', effectiveOn: DAY, ratioNum: 2, ratioDen: 1, fault: 'negative' });
      expect(said()).toBe(KEEPS);
    });

    it('names no Resume where the banner above shows none', async () => {
      await paused([IB_ASSUMED_SPLIT], null);
      expect(said()).toBeUndefined();
      expect(primaries()).toHaveLength(0);
    });
  });

  it('a flat run shows the no-shares text', async () => {
    await mount([{ ...IB_ASSUMED_SPLIT, ...FLAT }]);
    expect(text()).toBe('The price provider reports a 2-for-1 split on 2026-12-08. Until you answer, the run assumes it; it holds no shares.');
  });

  it('shows one block per split, oldest first', async () => {
    await mount([IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: '2026-12-03', ratioNum: 1, ratioDen: 4 }]);
    const ids = [...container.querySelectorAll('[data-testid^="ibSplitText-"]')].map((e) => e.getAttribute('data-testid'));
    expect(ids).toEqual(['ibSplitText-2026-12-03', 'ibSplitText-2026-12-08']);
    expect(text('2026-12-03')).toContain('a 1-for-4 split on 2026-12-03');
    expect(container.querySelectorAll('h2')).toHaveLength(1);
  });

  it('Split as assumed posts the answer and reloads', async () => {
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitAsAssumed-${DAY}`);
    expect([...calls]).toEqual([{ method: 'POST', url: CORRECTIONS, body: { kind: 'split', effectiveOn: DAY } }]);
    expect(changed).toBe(1);
    expect(alertText()).toBeUndefined();
  });

  it('answers the split whose button was pressed', async () => {
    await mount([IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: '2026-12-03' }]);
    await h.clickId('ibSplitAsAssumed-2026-12-03');
    expect(calls[0]!.body).toEqual({ kind: 'split', effectiveOn: '2026-12-03' });
  });

  it('No split asks first, then posts none with the date', async () => {
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitNo-${DAY}`);
    expect(dialogText()).toContain(
      'Say there was no split? The run goes back to its old share count and reads prices as if they had not been adjusted.',
    );
    expect(calls).toHaveLength(0);
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: CORRECTIONS, body: { kind: 'none', effectiveOn: DAY } }]);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('Cancel on the "No split" question sends nothing', async () => {
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitNo-${DAY}`);
    await h.click('Cancel');
    expect(calls).toHaveLength(0);
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);
  });

  it('Fix shares and price opens the dialog with the date fixed and posts manual', async () => {
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitFix-${DAY}`);
    expect(inputByTestId('ibManualDate').value).toBe(DAY);
    expect(inputByTestId('ibManualDate').readOnly).toBe(true);
    await h.type('ibManualShares', '21');
    await h.type('ibManualAvg', '47.62');
    await h.submit();
    expect([...calls]).toEqual([
      { method: 'POST', url: CORRECTIONS, body: { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: '47.62' } },
    ]);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('shows a refusal', async () => {
    post.status = 422;
    post.json = { error: 'ib-split-answered' };
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitAsAssumed-${DAY}`);
    expect(alertText()).toBe('That split is already answered. Take the answer back first.');
    expect(changed).toBe(1);
  });

  describe('two assumed splits', () => {
    const EARLIER = '2026-12-03';
    const mountTwo = () => mount([IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: EARLIER }]);

    it('every button is named with its split date, so no two share a name', async () => {
      await mountTwo();
      const names = [...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
      expect(new Set(names).size).toBe(names.length);
      expect(byId(`ibSplitAsAssumed-${EARLIER}`)!.getAttribute('aria-label')).toBe(`Split as assumed ${EARLIER}`);
      expect(byId(`ibSplitNo-${DAY}`)!.getAttribute('aria-label')).toBe(`No split ${DAY}`);
    });

    it('a refusal shows under the split it answered, not under the banner title', async () => {
      post.status = 422;
      post.json = { error: 'ib-split-answered' };
      await mountTwo();
      await h.clickId(`ibSplitAsAssumed-${EARLIER}`);
      const alert = document.querySelector('[role="alert"]')!;
      expect(alert.textContent).toBe('That split is already answered. Take the answer back first.');
      expect(byId(`ibSplitBlock-${EARLIER}`)!.contains(alert)).toBe(true);
      expect(byId(`ibSplitBlock-${DAY}`)!.contains(alert)).toBe(false);
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    });
  });

  it('a refusal is gone once nothing is assumed, and does not come back with a later split', async () => {
    post.status = 422;
    post.json = { error: 'ib-split-answered' };
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitAsAssumed-${DAY}`);
    await mount([]);
    await mount([IB_ASSUMED_SPLIT]);
    expect(alertText()).toBeUndefined();
  });

  it('shows a refusal of "No split" in the question and keeps it open', async () => {
    post.status = 422;
    post.json = { error: 'ib-cycle-closed' };
    await mount([IB_ASSUMED_SPLIT]);
    await h.clickId(`ibSplitNo-${DAY}`);
    await h.click('Confirm');
    expect(alertText()).toBe('This belongs to a cycle that has ended. An ended cycle cannot be changed.');
    expect(h.dialogOpen()).toBe(true);
    expect(changed).toBe(1);
    await h.click('Cancel');
    expect(alertText()).toBeUndefined();
  });

  describe('a split entered by hand', () => {
    it('says it was entered by hand', async () => {
      await mount([OWNER]);
      expect(text()).toBe(
        'A 2-for-1 split on 2026-12-08 was entered by hand. Until you answer, the run assumes it: 20 shares at $50.00, was 10 at $100.00.',
      );
      await mount([{ ...OWNER, ...FLAT }]);
      expect(text()).toBe('A 2-for-1 split on 2026-12-08 was entered by hand. Until you answer, the run assumes it; it holds no shares.');
    });

    it('Remove this split asks first, then deletes and reloads', async () => {
      await mount([OWNER]);
      await h.clickId(`ibSplitRemove-${DAY}`);
      expect(dialogText()).toContain('Remove the split you entered? Prices and share counts are read as if it had never been entered.');
      expect(calls).toHaveLength(0);
      await h.click('Confirm');
      expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/ib/runs/5/splits/2026-12-08']]);
      expect(changed).toBe(1);
      expect(h.dialogOpen()).toBe(false);
    });

    it('with the calendar still listing the split, the removal pauses the run and the note says so', async () => {
      del.status = 200;
      del.json = { paused: openSplit({ effectiveOn: '2026-12-10' }) };
      await mount([OWNER]);
      await h.clickId(`ibSplitRemove-${DAY}`);
      await h.click('Confirm');
      expect(notes).toEqual([{ key: 'splitPause.ib.stillOnCalendar', params: { date: '2026-12-10' }, openOn: '2026-12-10' }]);
      expect(changed).toBe(1);
      expect(h.dialogOpen()).toBe(false);
    });

    it('a removal that leaves nothing standing says nothing', async () => {
      await mount([OWNER]);
      await h.clickId(`ibSplitRemove-${DAY}`);
      await h.click('Confirm');
      expect(notes).toEqual([]);
      expect(changed).toBe(1);
    });

    it('shows a refusal to remove it and keeps the question open', async () => {
      del.status = 422;
      del.json = { error: 'ib-split-in-use', runs: [7] };
      await mount([OWNER]);
      await h.clickId(`ibSplitRemove-${DAY}`);
      await h.click('Confirm');
      expect(alertText()).toBe('Run #7 needs this split: without it its books would be wrong.');
      expect(h.dialogOpen()).toBe(true);
      expect(changed).toBe(1);
    });

    it("a provider's split has no remove button", async () => {
      await mount([IB_ASSUMED_SPLIT]);
      expect(byId(`ibSplitRemove-${DAY}`)).toBeNull();
      expect(h.findButton('Remove this split')).toBeUndefined();
      await mount([OWNER]);
      expect(h.findButton('Remove this split')).toBeDefined();
    });
  });
});
