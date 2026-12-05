import { describe, expect, it } from 'bun:test';
import { ApiError } from '../../api';
import { lookup } from '../../i18n/catalog';
import { ibWriteErrorText } from './cycleEndText';
import { splitRunsText } from './splitErrText';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);

const NEW_CODES = [
  'ib-split-near-recorded',
  'ib-split-breaks-run',
  'ib-split-in-use',
  'ib-split-ends-other-run',
  'ib-none-not-hold',
  'ib-split-answer-first',
  'ib-split-merge-conflict',
  'ib-split-no-pair',
  'ib-try-again',
];

describe('splitRunsText', () => {
  it('words the refusal with the runs it names, "#7, #9" for the runs 7 and 9', () => {
    expect(splitRunsText(new ApiError(422, 'ib-split-in-use', { error: 'ib-split-in-use', runs: [7, 9] }), t)).toBe(
      'Run #7, #9 needs this split: without it its books would be wrong.',
    );
    expect(splitRunsText(new ApiError(409, 'ib-split-merge-conflict', { runs: [7] }), t)).toBe('Run #7 answered both days. Take one of its answers back first.');
  });

  it('is null without runs, with an empty list, with a list of no ids and for an error that is not an ApiError', () => {
    expect(splitRunsText(new ApiError(422, 'ib-split-in-use', {}), t)).toBeNull();
    expect(splitRunsText(new ApiError(422, 'ib-split-in-use', { runs: [] }), t)).toBeNull();
    expect(splitRunsText(new ApiError(422, 'ib-split-in-use', { runs: 'x' }), t)).toBeNull();
    expect(splitRunsText(new ApiError(422, 'ib-split-in-use', { runs: ['a'] }), t)).toBeNull();
    expect(splitRunsText(new Error('x'), t)).toBeNull();
  });

  it('every new refusal is worded in English and in Korean, and the ones that name runs carry {runs} in both', () => {
    for (const code of NEW_CODES) {
      for (const lang of ['en', 'ko'] as const) expect(lookup(lang, `ibErr.${code}`), `${lang} ${code}`).not.toBe(`ibErr.${code}`);
    }
    for (const code of ['ib-split-breaks-run', 'ib-split-in-use', 'ib-split-ends-other-run', 'ib-split-merge-conflict']) {
      expect(lookup('en', `ibErr.${code}`)).toContain('{runs}');
      expect(lookup('ko', `ibErr.${code}`)).toContain('{runs}');
    }
  });
});

describe('ibWriteErrorText with a refusal that names runs', () => {
  const RUN_CODES = ['ib-split-breaks-run', 'ib-split-in-use', 'ib-split-ends-other-run', 'ib-split-merge-conflict'];

  it('never shows a literal {runs}: a refusal with no usable runs words them as a dash', () => {
    for (const code of RUN_CODES) {
      for (const body of [{}, { runs: [] }, { runs: 'x' }, { runs: ['a'] }]) {
        const text = ibWriteErrorText(new ApiError(422, code as never, body), t);
        expect(text, code).not.toContain('{runs}');
        expect(text, code).toContain('—');
      }
    }
    expect(ibWriteErrorText(new ApiError(422, 'ib-split-in-use', {}), t)).toBe('Run — needs this split: without it its books would be wrong.');
  });

  it('words the runs it names, and any other refusal as before', () => {
    expect(ibWriteErrorText(new ApiError(422, 'ib-split-in-use', { runs: [7, 9] }), t)).toBe('Run #7, #9 needs this split: without it its books would be wrong.');
    expect(ibWriteErrorText(new ApiError(409, 'ib-split-no-pair', {}), t)).toBe('This was decided already.');
  });
});
