// An IB split is worded by how it was found; its dialogs open on the split's day with the ratio that is known or fits.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto } from '../../api.splitpause.types';
import { lookup } from '../../i18n/catalog';
import { inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { openSplit } from '../../testing/splitPause';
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

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', pauseCause: 'split' };
// Today's price against the last close: the day the split would take effect is today.
const PREMARKET: OpenSplitDto = {
  ...IB_SPLIT_HOLD,
  effectiveOn: '2026-12-08',
  seen: { ...IB_SPLIT_HOLD.seen!, beforeOn: '2026-12-07', afterOn: '2026-12-08', afterAt: 1_796_722_200 },
};

describe('IbHoldBanner by how the split was found', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (hold: OpenSplitDto | null) => {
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

  it('a jump against today\'s price shows both prices and their days', async () => {
    await mount(PREMARKET);
    expect(text('ibHoldText')).toStartWith('A price check compared SOXL $60.00 (close of 2026-12-07) with $30.00 (2026-12-08, 04:30). That fits a split of 2 for 1.');
    expect(lookup('ko', 'splitPause.found.missing', { ticker: 'SOXL' })).toBe('SOXL의 최근 종가가 없습니다. 분할 전후에 생기는 일입니다.');
  });

  it.each([
    ['due', 'The split calendar lists a split of SOXL, 2 for 1, on 2026-12-08.'],
    ['pending', 'The provider reports a split of SOXL, 2 for 1, on 2026-12-08. Its prices are not corrected yet.'],
  ] as const)('a %s split names the day and the ratio', async (found, words) => {
    await mount(openSplit({ found }));
    expect(text('ibHoldText')).toBe(words);
  });

  it('a calendar split whose ratio could not be read says so', async () => {
    await mount(openSplit({ numerator: null, denominator: null }));
    expect(text('ibHoldText')).toBe('The split calendar lists a split of SOXL, ratio unknown, on 2026-12-08.');
  });

  it('the split and manual dialogs open on the split day with the ratio', async () => {
    await mount(openSplit({ numerator: 1, denominator: 4 }));
    await h.click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-08');
    expect([inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['1', '4']);
    await h.click('Cancel');
    await h.click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-08');
  });
});
