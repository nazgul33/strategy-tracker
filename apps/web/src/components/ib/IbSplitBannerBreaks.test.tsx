// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedSplitDto, IbSplitBlockDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitBanner } = await import('./IbSplitBanner');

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
const OLDER = '2026-12-03';
const BOOKS: IbSplitBlockDto = { kind: 'books', effectiveOn: DAY, ratioNum: 2, ratioDen: 1, fault: 'ib-negative-shares' };

describe('IbSplitBanner: a split that breaks the books, an emptied split', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (splits: IbAssumedSplitDto[], block: IbSplitBlockDto | null) => {
    await act(async () => root.render(React.createElement(IbSplitBanner, { runId: 5, splits, block, today: '2026-12-09', onChanged: async () => {} })));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a books block shows ib.splitAssumed.breaks above its split and hides its Split as assumed button', async () => {
    await mount([IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: OLDER }], BOOKS);
    expect(byId(`ibSplitBreaks-${DAY}`)!.textContent).toBe(lookup('en', 'ib.splitAssumed.breaks'));
    expect(byId(`ibSplitAsAssumed-${DAY}`)).toBeNull();
    // The answers that change the books stay.
    expect(byId(`ibSplitFix-${DAY}`)).not.toBeNull();
    expect(byId(`ibSplitNo-${DAY}`)).not.toBeNull();
    // The line stands above the split's own text.
    const block = byId(`ibSplitBreaks-${DAY}`)!;
    expect(block.compareDocumentPosition(byId(`ibSplitText-${DAY}`)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Another split, and the same split under another kind of block, are as before.
    expect(byId(`ibSplitBreaks-${OLDER}`)).toBeNull();
    expect(byId(`ibSplitAsAssumed-${OLDER}`)).not.toBeNull();
    await mount([IB_ASSUMED_SPLIT], null);
    expect(byId(`ibSplitBreaks-${DAY}`)).toBeNull();
    expect(byId(`ibSplitAsAssumed-${DAY}`)).not.toBeNull();
    await mount([IB_ASSUMED_SPLIT], { kind: 'merge', ownerOn: DAY, providerOn: OLDER, ratioNum: 2, ratioDen: 1 });
    expect(byId(`ibSplitAsAssumed-${DAY}`)).not.toBeNull();
  });

  it('an emptied split reads textEmptied (provider) and textOwnerEmptied (owner)', async () => {
    const emptied = { ...IB_ASSUMED_SPLIT, sharesBefore: 3, avgBefore: '1000000', shares: 0, avg: null };
    await mount([emptied], null);
    expect(byId(`ibSplitText-${DAY}`)!.textContent).toBe(
      'The price provider reports a 2-for-1 split on 2026-12-08. Until you answer, the run assumes it: its 3 shares round down to none. If your broker paid cash for them, use Fix shares and price with the cash received.',
    );
    await mount([{ ...emptied, source: 'owner' }], null);
    expect(byId(`ibSplitText-${DAY}`)!.textContent).toBe(
      'A 2-for-1 split on 2026-12-08 was entered by hand. Until you answer, the run assumes it: its 3 shares round down to none. If your broker paid cash for them, use Fix shares and price with the cash received.',
    );
    // A run that held no shares is not emptied: the shorter text.
    await mount([{ ...emptied, sharesBefore: 0, avgBefore: null }], null);
    expect(byId(`ibSplitText-${DAY}`)!.textContent).toContain('it holds no shares');
  });
});
