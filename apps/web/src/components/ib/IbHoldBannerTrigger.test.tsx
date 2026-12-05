// A hold is worded by what raised it (`trigger`), not by the closes stored now; its dialogs open on `splitOn`.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto, IbSplitHoldDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbHoldBanner } = await import('./IbHoldBanner');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', holdReason: 'split-suspected' };
// A pre-market hold: the last close 2026-12-07 and the pre-market price of 2026-12-08, the day the split would take effect.
const PREMARKET: IbSplitHoldDto = {
  prevDate: '2026-12-07',
  prevClose: '600000',
  lastDate: '2026-12-08',
  lastClose: '300000',
  suggested: { ratioNum: 2, ratioDen: 1 },
  trigger: 'premarket',
  splitOn: '2026-12-08',
};

describe('IbHoldBanner by trigger', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (hold: IbSplitHoldDto | null) => {
    await act(async () => root.render(React.createElement(IbHoldBanner, { run: HELD, hold, today: '2026-12-09', onChanged: async () => {} })));
    await h.flush();
  };
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent;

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

  it('a premarket hold reads ib.hold.textPremarket and the premarket line, whatever closes are stored', async () => {
    await mount(PREMARKET);
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.textPremarket'));
    expect(text('ibHoldPremarket')).toBe('Last close 2026-12-07 $60.00 → pre-market 2026-12-08 $30.00');
    expect(text('ibHoldCloses')).toBeUndefined();
    // No closes stored: a premarket hold still says what raised it.
    await mount({ ...PREMARKET, prevClose: null, lastClose: null, suggested: null });
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.textPremarket'));
    expect(text('ibHoldPremarket')).toBe('Last close 2026-12-07 — → pre-market 2026-12-08 —');
    expect(lookup('ko', 'ib.hold.premarket', { lastDate: '2026-12-07', lastClose: '$60.00', date: '2026-12-08', price: '$30.00' })).toBe(
      '직전 종가 2026-12-07 $60.00 → 프리마켓 2026-12-08 $30.00',
    );
  });

  it("a closes hold reads ib.hold.text from the row's prices; a missing one ib.hold.textNoBars; a hold with no trigger as before", async () => {
    // The trigger decides, not the closes stored now: a closes hold with no close stored still says prices moved.
    await mount({ ...IB_SPLIT_HOLD, trigger: 'closes', prevClose: null, lastClose: null });
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.text'));
    expect(text('ibHoldCloses')).toBe('Closes: 2026-12-04 — → 2026-12-07 —');
    await mount({ ...IB_SPLIT_HOLD, trigger: 'missing' });
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.textNoBars'));
    await mount({ ...IB_SPLIT_HOLD, trigger: null });
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.text'));
    await mount({ ...IB_SPLIT_HOLD, trigger: null, prevClose: null });
    expect(text('ibHoldText')).toBe(lookup('en', 'ib.hold.textNoBars'));
  });

  it('the split and manual dialogs open on splitOn', async () => {
    await mount(PREMARKET);
    await h.click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-08');
    await h.click('Cancel');
    await h.click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-08');
  });

  it('with splitOn null the dialogs keep the default of a hold stored before it: the last date, else today', async () => {
    await mount(IB_SPLIT_HOLD);
    await h.click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
  });
});
