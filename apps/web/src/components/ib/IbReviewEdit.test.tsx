// The edit dialog of the IB Pending tab: it takes the kind saved on a row and the order the row matches from the tags of the view's left side
// (`saved-kind`, `ib-order`), and the day of the group a row is shown under.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { ibReviewTab } from '../../testing/ibReviewTab';
import { groupWire, lineWire, sideWire } from '../../testing/pendingView';

GlobalRegistrator.register();

const tab = await ibReviewTab();
const { h, state, start, stop, mount } = tab;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const OTHER = IB_PENDING_BY_LABEL['not-expected'];

const select = () => elementByTestId('ibPendingKindSelect') as HTMLSelectElement;
const firstOption = () => select().options[0]!.textContent;
const dateValue = () => (elementByTestId('ibPendingDateInput') as HTMLInputElement).value;

describe('the edit dialog of the IB Pending tab takes its row from the view', () => {
  beforeEach(() => start());
  afterEach(stop);

  it('a row on an assumed day starts at its matched order, with no saved kind', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN]);
    await h.clickId('ibPendingEdit-41');
    expect(firstOption()).toBe('From the matched order (Main buy)');
    expect(select().value).toBe('');
    expect(dateValue()).toBe('2026-12-07');
  });

  it('a row with no matched order starts at "Not set"', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [OTHER]);
    await h.clickId('ibPendingEdit-44');
    expect(firstOption()).toBe('Not set');
    expect(select().value).toBe('');
  });

  it('a row whose saved kind differs from its match starts at the saved kind and still names the match', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [{ ...MAIN, orderKind: 'average', bookKind: 'average' }]);
    await h.clickId('ibPendingEdit-41');
    expect(select().value).toBe('average');
    expect(firstOption()).toBe('From the matched order (Main buy)');
  });

  it("a row shown under another day's group opens dated that day, with its saved kind and matched order, and saves them", async () => {
    const L48 = sideWire('L48', {
      side: 'buy', filledOn: '2026-12-09', orderPrice: '718000', shares: 3, price: '600000', fee: 9, shot: 1, source: 'screenshot', captureId: 9, hasImage: true, handOnly: 'undated',
      tags: [
        { t: 'ib-label', label: 'as-expected', planShares: null },
        { t: 'books-as', kind: 'quarter' },
        { t: 'undated', day: '2026-12-07', shot: 1, placed: true },
        { t: 'ib-order', side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' },
        { t: 'saved-kind', kind: 'quarter' },
      ],
    });
    tab.tab.view.body = {
      today: '2026-12-10',
      groups: [groupWire('2026-12-07', 5, { shots: [{ ordinal: 1, captureId: 9, rows: 1 }], lines: [lineWire('new', L48, null)] })],
    };
    await mount(ibAssumedDetail([]), null);
    await h.clickId('ibPendingEdit-48');
    expect(dateValue()).toBe('2026-12-07');
    expect(select().value).toBe('quarter');
    expect(firstOption()).toBe('From the matched order (Main buy)');
    await h.submit();
    const put = state.calls.find((c) => c.method === 'PUT' && c.url.includes('/pending/48'));
    expect(put).toBeDefined();
    expect(put!.body).toMatchObject({ filledOn: '2026-12-07', orderKind: 'quarter' });
  });
});
