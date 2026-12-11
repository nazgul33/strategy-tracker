import { expect, test } from 'bun:test';

import type { CaptureEventDto } from './api';
import { lookup } from './i18n/catalog';
import { IB_LABEL_COUNTS, NO_LABELS } from './testing/ibPending';
import { captureEventLines, uploadItemLines, wantsPending } from './uploadlines';
import type { UploadLine } from './uploadlines';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

type IbEvent = Extract<CaptureEventDto, { type: 'ib-outcome' }>;
const ib = (outcome: IbEvent['outcome'], runId = 5): IbEvent => ({ type: 'ib-outcome', runId, ticker: 'SOXL', outcome });
const counts = (waiting: number, dropped: number, possibleDuplicates: number, labels = NO_LABELS) =>
  ib({ waiting, dropped, possibleDuplicates, labels });

const HEAD: UploadLine = { tone: 'ok', depth: 0, text: 'SOXL → IB run #5: 3 waiting on its Pending tab', href: '#/ib/5?tab=pending' };
const NOTHING: UploadLine = { tone: 'info', depth: 0, text: 'SOXL → IB run #5: nothing new to confirm.' };
const DROPPED: UploadLine = { tone: 'info', depth: 1, text: '2 already booked, waiting or rejected on this run — not added again.' };

test('waiting fills without labels: one head line linking to the Pending tab', () => {
  expect(captureEventLines(counts(3, 0, 0), en)).toEqual([HEAD]);
});

test('the labels line lists the labels with a count, in the fixed order, and leaves the others out', () => {
  const labels = { ...NO_LABELS, 'not-checked': 1, 'as-expected': 2, 'no-orders': 4, differs: 1 };
  expect(captureEventLines(counts(8, 0, 0, labels), en)[1]).toEqual({
    tone: 'info',
    depth: 1,
    text: 'Of those: 2 as expected, 1 differing from the order, 4 on a day with no orders, 1 not checked yet.',
  });
});

test('all six labels read right, one by one', () => {
  const only = (label: keyof typeof NO_LABELS, n: number) => captureEventLines(counts(n, 0, 0, { ...NO_LABELS, [label]: n }), en)[1]!.text;
  expect(only('as-expected', 3)).toBe('Of those: 3 as expected.');
  expect(only('differs', 3)).toBe('Of those: 3 differing from the order.');
  expect(only('already-booked', 3)).toBe('Of those: 3 for an order already booked.');
  expect(only('not-expected', 3)).toBe('Of those: 3 not expected.');
  expect(only('no-orders', 3)).toBe('Of those: 3 on a day with no orders.');
  expect(only('not-checked', 3)).toBe('Of those: 3 not checked yet.');
});

test('a take-in of one row of each label lists all six', () => {
  expect(captureEventLines(counts(6, 0, 0, IB_LABEL_COUNTS), en)[1]!.text).toBe(
    'Of those: 1 as expected, 1 differing from the order, 1 for an order already booked, 1 not expected, 1 on a day with no orders, 1 not checked yet.',
  );
});

test('waiting with labels, dropped and possible duplicates: the head, the labels, then each count', () => {
  expect(captureEventLines(counts(3, 2, 1, { ...NO_LABELS, 'as-expected': 3 }), en)).toEqual([
    HEAD,
    { tone: 'info', depth: 1, text: 'Of those: 3 as expected.' },
    DROPPED,
    { tone: 'warn', depth: 1, text: 'Possible duplicates marked: 1 — compare before confirming. On a day with no orders sent, every booked fill of the side counts.' },
  ]);
});

test('nothing waiting but fills dropped: the nothing-new line without a link, then the dropped line and no labels line', () => {
  expect(captureEventLines(counts(0, 2, 0), en)).toEqual([NOTHING, DROPPED]);
});

test('nothing waiting and nothing dropped: the nothing-new line only', () => {
  expect(captureEventLines(counts(0, 0, 0), en)).toEqual([NOTHING]);
});

test("'duplicate': this screenshot was taken in already, linking to the Pending tab", () => {
  expect(captureEventLines(ib('duplicate'), en)).toEqual([
    {
      tone: 'info',
      depth: 0,
      text: 'SOXL → IB run #5: this screenshot was already taken in for this run — nothing was added.',
      href: '#/ib/5?tab=pending',
    },
  ]);
});

test('no-run and ambiguous name IB, and still name the other two strategies', () => {
  expect(captureEventLines({ type: 'no-run', ticker: 'SOXL', strategy: 'ib' }, en)[0]!.text).toBe('SOXL: no active IB run.');
  expect(captureEventLines({ type: 'ambiguous', ticker: 'SOXL', strategy: 'ib' }, en)[0]!.text).toBe(
    'SOXL: several active IB runs — open the run you mean and upload from its page.',
  );
  expect(captureEventLines({ type: 'no-run', ticker: 'SOXL', strategy: 'mr' }, en)[0]!.text).toBe('SOXL: no active MR run.');
  expect(captureEventLines({ type: 'no-run', ticker: 'SOXL', strategy: 'vr' }, en)[0]!.text).toBe('SOXL: no active VR run.');
});

test('uploadItemLines keeps the order of a pin-skipped followed by an ib-outcome', () => {
  const lines = uploadItemLines({ events: [{ type: 'pin-skipped', runId: 5, tickers: ['TQQQ'] }, counts(3, 0, 0)] }, en);
  expect(lines).toHaveLength(2);
  expect(lines[0]!.text).toContain('TQQQ');
  expect(lines[1]).toEqual(HEAD);
});

test('ko: every line reads in Korean with no placeholder left', () => {
  const lines = captureEventLines(counts(6, 2, 1, IB_LABEL_COUNTS), ko);
  expect(lines[0]!.text).toBe('SOXL → IB 런 #5: 확인 대기 탭에 6건 대기 중');
  expect(lines.map((l) => l.depth)).toEqual([0, 1, 1, 1]);
  const all = [
    ...lines,
    ...captureEventLines(ib('duplicate'), ko),
    ...captureEventLines(counts(0, 0, 0), ko),
    ...captureEventLines({ type: 'no-run', ticker: 'SOXL', strategy: 'ib' }, ko),
    ...captureEventLines({ type: 'ambiguous', ticker: 'SOXL', strategy: 'ib' }, ko),
  ];
  for (const l of all) {
    expect(l.text).not.toContain('{');
    expect(l.text).not.toMatch(/[A-Za-z]+\.[A-Za-z]+/);
  }
  expect(captureEventLines({ type: 'no-run', ticker: 'SOXL', strategy: 'ib' }, ko)[0]!.text).toBe('SOXL: 활성 IB 런이 없습니다.');
});

const upload = (...events: CaptureEventDto[]) => [{ events }];
const MR_DUPLICATE: CaptureEventDto = { type: 'outcome', runId: 1, ticker: 'QQQ', outcome: 'duplicate' };

const IB = { strategy: 'ib' } as const;
const VR = { strategy: 'vr' } as const;
const MR = { strategy: 'mr' } as const;

test('wantsPending: IB fills waiting count for the IB target and for that run, not for another target or run', () => {
  expect(wantsPending(upload(counts(1, 0, 0)), IB)).toBe(true);
  expect(wantsPending(upload(counts(1, 0, 0)), { runId: 5 })).toBe(true);
  expect(wantsPending(upload(counts(1, 0, 0)), MR)).toBe(false);
  expect(wantsPending(upload(counts(1, 0, 0)), VR)).toBe(false);
  expect(wantsPending(upload(counts(1, 0, 0)), { runId: 6 })).toBe(false);
});

test('wantsPending: nothing waiting, or a duplicate: never', () => {
  expect(wantsPending(upload(counts(0, 2, 0)), IB)).toBe(false);
  expect(wantsPending(upload(counts(0, 2, 0)), { runId: 5 })).toBe(false);
  expect(wantsPending(upload(ib('duplicate')), IB)).toBe(false);
  expect(wantsPending(upload(ib('duplicate')), { runId: 5 })).toBe(false);
});

test('wantsPending: an ib-outcome of another run does not count beside one for this run, a VR outcome does not count for the IB target', () => {
  expect(wantsPending(upload(counts(1, 0, 0, NO_LABELS)), { runId: 6 })).toBe(false);
  expect(wantsPending(upload(MR_DUPLICATE, counts(1, 0, 0)), { runId: 5 })).toBe(true);
  expect(wantsPending(upload(MR_DUPLICATE, counts(1, 0, 0)), { runId: 6 })).toBe(false);
  expect(wantsPending([{ events: [MR_DUPLICATE] }, { events: [counts(2, 0, 0)] }], IB)).toBe(true);
  const vrWaiting: CaptureEventDto = { type: 'vr-outcome', runId: 5, ticker: 'TQQQ', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } };
  expect(wantsPending(upload(vrWaiting), IB)).toBe(false);
  expect(wantsPending(upload(counts(1, 0, 0)), VR)).toBe(false);
});
