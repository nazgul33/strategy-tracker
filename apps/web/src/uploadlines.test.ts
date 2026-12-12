import { describe, expect, test } from 'bun:test';

import type { CaptureEventDto } from './api';
import { lookup } from './i18n/catalog';
import { booked, outcome, pendingConflict, row, t, view } from './testing/uploadlines';
import { captureEventLines, wantsPending } from './uploadlines';

describe('captureEventLines', () => {
  test('pending rows: head with run link, fill lines, and the three fix-in-Pending reasons', () => {
    const lines = captureEventLines(
      outcome({
        pending: [
          row(),
          row({ id: 2, side: 'sell', shares: 10, price: '134.05', filledOn: '2026-11-23', detectedFilledOn: null, dateAfterToday: true, needsBucket: true }),
        ],
      }),
      t,
    );
    expect(view(lines)).toEqual([
      { tone: 'ok', depth: 0, text: 'NVDA → run #7: 2 waiting in Pending', href: '#/mr/7?tab=pending' },
      { tone: 'ok', depth: 1, text: 'Buy 10 @ $131.20 on 2026-11-23', href: undefined },
      { tone: 'ok', depth: 1, text: 'Sell 10 @ $134.05 on 2026-11-23', href: undefined },
      { tone: 'warn', depth: 2, text: 'No trade date was read, so 2026-11-23 was used — check it in Pending.', href: undefined },
      { tone: 'warn', depth: 2, text: 'The trade date read (2026-11-23) is after today — fix it in Pending.', href: undefined },
      { tone: 'warn', depth: 2, text: 'Choose the bucket in Pending.', href: undefined },
    ]);
    expect(lines.map((l) => l.depth)).toEqual([0, 1, 1, 2, 2, 2]);
  });

  test('a row with mergeHint points to Pending to choose the bucket', () => {
    const lines = captureEventLines(outcome({ pending: [row({ mergeHint: true })] }), t);
    expect(view(lines).at(-1)).toEqual({ tone: 'warn', depth: 2, text: 'Several buys in this screenshot: choose the bucket in Pending.', href: undefined });
  });

  test('booked-earlier warning sits above the pending head', () => {
    const lines = captureEventLines(outcome({ pending: [row()], bookedEarlier: true }), t);
    expect(view(lines)).toEqual([
      { tone: 'warn', depth: 0, text: 'Fills from this image were already confirmed earlier — the rows below may be duplicates. Check before confirming.', href: undefined },
      { tone: 'ok', depth: 0, text: 'NVDA → run #7: 1 waiting in Pending', href: '#/mr/7?tab=pending' },
      { tone: 'ok', depth: 1, text: 'Buy 10 @ $131.20 on 2026-11-23', href: undefined },
    ]);
    // Without pending rows there is nothing the warning could be about.
    expect(captureEventLines(outcome({ bookedEarlier: true, conflicts: [booked({ id: 1, status: 'open' })] }), t).map((l) => l.text)).not.toContain(
      t('upload.bookedEarlier'),
    );
  });

  test('conflicts: head only beside pending rows, and the four variants worded like the bot', () => {
    const conflicts = [booked({ id: 1, status: 'open' }), booked({ id: 2, status: 'dismissed' }), booked({ id: null, status: 'fill-gone' }), pendingConflict];
    expect(view(captureEventLines(outcome({ conflicts }), t))).toEqual([
      { tone: 'warn', depth: 0, text: 'Buy 5 NVDA on 2026-11-20 — read $130.00, booked fill #12 has $131.00. Correction listed in Pending.', href: undefined },
      { tone: 'info', depth: 0, text: 'Buy 5 NVDA on 2026-11-20 — read $130.00, booked fill #12 has $131.00. You dismissed this correction before; not listed again.', href: undefined },
      { tone: 'warn', depth: 0, text: 'Buy 5 NVDA on 2026-11-20 — read $130.00, but booked fill #12 no longer exists. Nothing to correct.', href: undefined },
      { tone: 'warn', depth: 0, text: 'Buy 5 NVDA on 2026-11-20 — read $130.00, but pending row #44 has $129.50. Resolve that row first.', href: undefined },
    ]);
    // A booked conflict without a correction row reads like an open one.
    expect(captureEventLines(outcome({ conflicts: [booked(null)] }), t)[0]!.text).toBe(
      'Buy 5 NVDA on 2026-11-20 — read $130.00, booked fill #12 has $131.00. Correction listed in Pending.',
    );

    const mixed = captureEventLines(outcome({ pending: [row()], conflicts: [pendingConflict] }), t);
    expect(view(mixed).slice(0, 3)).toEqual([
      { tone: 'warn', depth: 0, text: 'Conflicts — these were not booked:', href: undefined },
      { tone: 'warn', depth: 0, text: 'Buy 5 NVDA on 2026-11-20 — read $130.00, but pending row #44 has $129.50. Resolve that row first.', href: undefined },
      { tone: 'ok', depth: 0, text: 'NVDA → run #7: 1 waiting in Pending', href: '#/mr/7?tab=pending' },
    ]);
  });

  test('a grown order is worded by the shares, against a waiting row and a booked fill', () => {
    const lines = captureEventLines(outcome({ conflicts: [{ ...pendingConflict, shares: 10, grewFrom: 4 }, { ...booked({ id: 1, status: 'open' }), shares: 10, grewFrom: 4 }] }), t);
    expect(view(lines)).toEqual([
      { tone: 'warn', depth: 0, text: 'Buy NVDA on 2026-11-20 — read 10 sh @ $130.00, but pending row #44 has 4 sh @ $129.50. Resolve that row first: edit it to 10 sh in the web app and confirm it, or confirm it and send this screenshot again.', href: undefined },
      { tone: 'warn', depth: 0, text: 'Buy NVDA on 2026-11-20 — read 10 sh @ $130.00, but booked fill #12 has 4 sh @ $131.00. Correction listed in Pending.', href: undefined },
    ]);
  });

  test('a grown order that was dismissed, and an order booked in several fills', () => {
    const lines = captureEventLines(outcome({ conflicts: [
      { ...booked({ id: 1, status: 'dismissed' }), shares: 10, grewFrom: 4 },
      { ...booked({ id: null, status: 'several' }), shares: 10, several: { count: 2, shares: 7 } },
    ] }), t);
    expect(view(lines)).toEqual([
      { tone: 'info', depth: 0, text: 'Buy NVDA on 2026-11-20 — booked fill #12: 4 → 10 sh @ $130.00. You dismissed this correction before; not listed again.', href: undefined },
      { tone: 'warn', depth: 0, text: 'Buy NVDA on 2026-11-20 — read 10 sh @ $130.00, but this order is booked in 2 fills (7 sh in all, the first is #12). Check the fills yourself; no correction was made.', href: undefined },
    ]);
  });

  test('duplicate', () => {
    expect(view(captureEventLines(outcome('duplicate'), t))).toEqual([
      { tone: 'info', depth: 0, text: 'Already uploaded, nothing new — every fill is booked or pending, or a correction is waiting in Pending.', href: undefined },
    ]);
  });
});

describe('wantsPending', () => {
  test('true for a pending row or an open booked correction, false otherwise', () => {
    const mr = { strategy: 'mr' } as const;
    const noRun = { type: 'no-run', ticker: 'X', strategy: 'mr' } as const;
    expect(wantsPending([{ events: [outcome({ pending: [row()] })] }], mr)).toBe(true);
    expect(wantsPending([{ events: [outcome({ conflicts: [booked({ id: 1, status: 'open' })] })] }], mr)).toBe(true);
    expect(wantsPending([{ events: [noRun] }, { events: [outcome({ pending: [row()] })] }], mr)).toBe(true);

    expect(wantsPending([{ events: [outcome('duplicate')] }], mr)).toBe(false);
    expect(wantsPending([{ events: [noRun] }], mr)).toBe(false);
    expect(wantsPending([{ events: [outcome({ conflicts: [booked({ id: 2, status: 'dismissed' }), booked({ id: null, status: 'fill-gone' })] })] }], mr)).toBe(false);
    expect(wantsPending([{ events: [outcome({ conflicts: [pendingConflict] })] }], mr)).toBe(false);
    expect(wantsPending([{ events: undefined }], mr)).toBe(false);
    expect(wantsPending([], mr)).toBe(false);
  });
});

describe('ko catalog', () => {
  test('ko catalog renders the fill line in Korean', () => {
    expect(lookup('ko', 'upload.fillLine', { side: '매수', shares: 10, price: '131.20', date: '2026-11-23' })).toBe('2026-11-23 매수 10주 @ $131.20');
  });

  test('ko catalog renders the vision in-use line with the Korean source words', () => {
    const params = {
      model: 'm',
      modelSource: lookup('ko', 'upload.visionSourceSettings'),
      baseUrl: 'u',
      baseUrlSource: lookup('ko', 'upload.visionSourceEnv'),
      keySource: lookup('ko', 'upload.visionSourceNone'),
    };
    expect(lookup('ko', 'upload.visionInUse', params)).toBe('사용 중: 모델 m (설정), URL u (환경변수), 키 (API Key 없음).');
  });
});
