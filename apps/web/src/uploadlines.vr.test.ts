import { expect, test } from 'bun:test';

import type { CaptureEventDto } from './api';
import { lookup } from './i18n/catalog';
import { captureEventLines, uploadItemLines, wantsPending } from './uploadlines';
import type { UploadLine } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

type VrEvent = Extract<CaptureEventDto, { type: 'vr-outcome' }>;
const vr = (outcome: VrEvent['outcome'], runId = 5): VrEvent => ({ type: 'vr-outcome', runId, ticker: 'TQQQ', outcome });
const counts = (waiting: number, dropped: number, possibleDuplicates: number) => vr({ waiting, dropped, possibleDuplicates });

const HEAD: UploadLine = { tone: 'ok', depth: 0, text: 'TQQQ → VR run #5: 3 waiting on its Pending tab', href: '#/vr/5?tab=pending' };
const NOTHING: UploadLine = { tone: 'info', depth: 0, text: 'TQQQ → VR run #5: nothing new to confirm.' };
const DROPPED: UploadLine = { tone: 'info', depth: 1, text: '2 not added again (already booked, waiting or rejected on this run, or repeated in this screenshot).' };

test('waiting fills: one head line linking to the Pending tab', () => {
  expect(captureEventLines(counts(3, 0, 0), en)).toEqual([HEAD]);
});

test('waiting with dropped and possible duplicates: the head, then each count', () => {
  expect(captureEventLines(counts(3, 2, 1), en)).toEqual([
    HEAD,
    DROPPED,
    { tone: 'warn', depth: 1, text: 'Possible duplicates marked: 1 — compare before confirming.' },
  ]);
});

test('possible duplicates without dropped fills', () => {
  expect(captureEventLines(counts(3, 0, 4), en)).toEqual([
    HEAD,
    { tone: 'warn', depth: 1, text: 'Possible duplicates marked: 4 — compare before confirming.' },
  ]);
});

test('nothing waiting but fills dropped: its own line without a link, then the dropped line', () => {
  expect(captureEventLines(counts(0, 2, 0), en)).toEqual([NOTHING, DROPPED]);
});

test('nothing waiting and nothing dropped: the nothing-new line only', () => {
  expect(captureEventLines(counts(0, 0, 0), en)).toEqual([NOTHING]);
});

test("'duplicate': this screenshot was taken in already, linking to the Pending tab, without claiming fills wait", () => {
  expect(captureEventLines(vr('duplicate'), en)).toEqual([
    {
      tone: 'info',
      depth: 0,
      text: 'TQQQ → VR run #5: this screenshot was already taken in for this run — nothing was added.',
      href: '#/vr/5?tab=pending',
    },
  ]);
});

test('the dropped line reads right for one fill and for many', () => {
  expect(captureEventLines(counts(0, 1, 0), en)[1]!.text).toBe('1 not added again (already booked, waiting or rejected on this run, or repeated in this screenshot).');
  expect(captureEventLines(counts(0, 7, 0), en)[1]!.text).toBe('7 not added again (already booked, waiting or rejected on this run, or repeated in this screenshot).');
});

type Named = NonNullable<Extract<VrEvent['outcome'], object>['droppedFills']>;
const named = (n: number): Named =>
  Array.from({ length: n }, (_, i) => ({
    side: i % 2 === 0 ? ('buy' as const) : ('sell' as const),
    shares: i + 1,
    price: '44.39',
    date: '2026-11-09',
    orderPrice: i === 1 ? null : '44.39',
    kind: (['booked', 'waiting', 'rejected'] as const)[i % 3]!,
  }));

test('the fills the heuristic passes dropped are named under the dropped line', () => {
  const lines = captureEventLines(vr({ waiting: 3, dropped: 4, possibleDuplicates: 1, droppedFills: named(3) }), en);
  expect(lines.map((l) => [l.tone, l.depth, l.text])).toEqual([
    ['ok', 0, 'TQQQ → VR run #5: 3 waiting on its Pending tab'],
    ['info', 1, '4 not added again (already booked, waiting or rejected on this run, or repeated in this screenshot).'],
    ['info', 2, 'Buy 1 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a booked fill.'],
    ['info', 2, 'Sell 2 @ $44.39 on 2026-11-09: taken as the same as a waiting row.'],
    ['info', 2, 'Buy 3 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a rejected row.'],
    ['warn', 1, 'Possible duplicates marked: 1 — compare before confirming.'],
  ]);
});

test('at most 5 named fills, then "and N more"; with nothing waiting they follow the nothing-new line', () => {
  const lines = captureEventLines(vr({ waiting: 0, dropped: 8, possibleDuplicates: 0, droppedFills: named(8) }), en);
  expect(lines).toHaveLength(1 + 1 + 5 + 1);
  expect(lines.at(-1)).toEqual({ tone: 'info', depth: 2, text: '…and 3 more.' });
  expect(captureEventLines(vr({ waiting: 0, dropped: 5, possibleDuplicates: 0, droppedFills: named(5) }), en).map((l) => l.text).join('\n')).not.toContain('more');
});

test('ko: the named lines read in Korean with no placeholder left', () => {
  const lines = captureEventLines(vr({ waiting: 1, dropped: 7, possibleDuplicates: 0, droppedFills: named(6) }), ko);
  expect(lines.map((l) => l.text).join('\n')).toContain('기록된 체결');
  for (const l of lines) expect(l.text).not.toContain('{');
});

test('guess drops that were set aside: a line after the dropped fills that points at the Pending tab', () => {
  const lines = captureEventLines(vr({ waiting: 1, dropped: 3, possibleDuplicates: 1, droppedFills: named(2), setAside: 2 }), en);
  expect(lines.map((l) => [l.tone, l.depth, l.text, l.href])).toEqual([
    ['ok', 0, 'TQQQ → VR run #5: 1 waiting on its Pending tab', '#/vr/5?tab=pending'],
    ['info', 1, '3 not added again (already booked, waiting or rejected on this run, or repeated in this screenshot).', undefined],
    ['info', 2, 'Buy 1 @ $44.39 on 2026-11-09 (order price $44.39): taken as the same as a booked fill.', undefined],
    ['info', 2, 'Sell 2 @ $44.39 on 2026-11-09: taken as the same as a waiting row.', undefined],
    ['info', 1, '2 set aside until the cycle ends: bring one back on the Pending tab if it is new.', '#/vr/5?tab=pending'],
    ['warn', 1, 'Possible duplicates marked: 1 — compare before confirming.', undefined],
  ]);
  expect(captureEventLines(counts(1, 0, 0), en).some((l) => l.text.includes('set aside'))).toBe(false);
});

test('ko: the set-aside line reads in Korean with no placeholder left', () => {
  const line = captureEventLines(vr({ waiting: 0, dropped: 2, possibleDuplicates: 0, setAside: 2 }), ko).find((l) => l.text.includes('보류'));
  expect(line?.text).toBeDefined();
  expect(line!.text).not.toContain('{');
});

test('uploadItemLines keeps the order of a pin-skipped followed by a vr-outcome', () => {
  const lines = uploadItemLines({ events: [{ type: 'pin-skipped', runId: 5, tickers: ['SOXL'] }, counts(3, 0, 0)] }, en);
  expect(lines).toHaveLength(2);
  expect(lines[0]!.text).toContain('SOXL');
  expect(lines[1]).toEqual(HEAD);
});

test('ko: the head line reads in Korean with no placeholder left', () => {
  const lines = captureEventLines(counts(3, 2, 1), ko);
  expect(lines[0]!.text).toBe('TQQQ → VR 런 #5: 확인 대기 탭에 3건 대기 중');
  for (const l of [...lines, ...captureEventLines(vr('duplicate'), ko), ...captureEventLines(counts(0, 0, 0), ko)]) {
    expect(l.text).not.toContain('{');
  }
});

const upload = (...events: CaptureEventDto[]) => [{ events }];
const MR_PENDING = { type: 'outcome', runId: 1, ticker: 'QQQ', outcome: { pending: [{ id: 2 }] } } as unknown as CaptureEventDto;
const MR_DUPLICATE: CaptureEventDto = { type: 'outcome', runId: 1, ticker: 'QQQ', outcome: 'duplicate' };

const VR = { strategy: 'vr' } as const;
const MR = { strategy: 'mr' } as const;

test('wantsPending: VR fills waiting count for the VR target and for that run, not for the MR target or another run', () => {
  expect(wantsPending(upload(counts(1, 0, 0)), VR)).toBe(true);
  expect(wantsPending(upload(counts(1, 0, 0)), { runId: 5 })).toBe(true);
  expect(wantsPending(upload(counts(1, 0, 0)), MR)).toBe(false);
  expect(wantsPending(upload(counts(1, 0, 0)), { runId: 6 })).toBe(false);
  // nothing waiting, or a duplicate: never
  expect(wantsPending(upload(counts(0, 2, 0)), VR)).toBe(false);
  expect(wantsPending(upload(counts(0, 2, 0)), { runId: 5 })).toBe(false);
  expect(wantsPending(upload(vr('duplicate')), VR)).toBe(false);
  expect(wantsPending(upload(vr('duplicate')), { runId: 5 })).toBe(false);
  // beside a duplicate mean-reversion outcome
  expect(wantsPending(upload(MR_DUPLICATE, counts(1, 0, 0)), { runId: 5 })).toBe(true);
  expect(wantsPending(upload(MR_DUPLICATE, counts(1, 0, 0)), { runId: 6 })).toBe(false);
  expect(wantsPending([{ events: [MR_DUPLICATE] }, { events: [counts(2, 0, 0)] }], VR)).toBe(true);
});

test('wantsPending: mean-reversion outcomes answer as before, whatever the target', () => {
  expect(wantsPending(upload(MR_PENDING), MR)).toBe(true);
  expect(wantsPending(upload(MR_PENDING), { runId: 1 })).toBe(true);
  expect(wantsPending(upload(MR_DUPLICATE), MR)).toBe(false);
  expect(wantsPending(upload(MR_DUPLICATE), { runId: 5 })).toBe(false);
  expect(wantsPending([{}], MR)).toBe(false);
});
