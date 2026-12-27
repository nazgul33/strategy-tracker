import { describe, expect, it } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { ApiErrorCode } from './api';
import { codeText, errorText, isRefusal, moveErrorText } from './errortext';
import { lookup } from './i18n/catalog';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);
const api = (status: number, code: string) => new ApiError(status, code as ApiErrorCode);

describe('errorText', () => {
  it('words an unreachable server, whatever the browser called it', () => {
    expect(errorText(new NetworkError('Failed to fetch'), en)).toBe('Could not reach the server. Check the connection and try again.');
    expect(errorText(new NetworkError('NetworkError when attempting to fetch resource.'), en, 'fillErr')).toBe(en('errNetwork'));
  });

  it('uses the prefixed catalog copy when the code has one', () => {
    expect(errorText(api(422, 'not-last'), en, 'fillErr')).toBe('Only the last fill of a bucket can be deleted.');
    expect(errorText(api(422, 'no-run'), en, 'recalcErr')).toBe('Run not found.');
    expect(errorText(api(500, 'pipeline-error'), en, 'triggerErr')).toBe(
      'The morning pipeline stopped before planning any run. See System notices below.',
    );
  });

  it('words a malformed trade date and a taken run name of the mean reversion screens, in both languages', () => {
    expect(errorText(api(422, 'invalid-fill-date'), en, 'fillErr')).toBe('Enter the trade date as a real date in YYYY-MM-DD form.');
    expect(errorText(api(422, 'invalid-fill-date'), ko, 'fillErr')).toBe('체결일은 실제로 있는 날짜를 YYYY-MM-DD 형식으로 입력하세요.');
    expect(errorText(api(409, 'name-taken'), en, 'fillErr')).toBe('Another run already uses this name. Choose a different name.');
    expect(errorText(api(409, 'name-taken'), ko, 'fillErr')).toBe('이미 다른 런이 이 이름을 사용하고 있습니다. 다른 이름을 입력하세요.');
  });

  it('words a refused side, price and fee of a mean reversion fill, in both languages', () => {
    expect(errorText(api(422, 'invalid-side'), en, 'fillErr')).toBe('Choose buy or sell.');
    expect(errorText(api(422, 'invalid-price'), en, 'fillErr')).toBe('Enter a price above $0 with at most 4 decimals.');
    expect(errorText(api(422, 'invalid-fee'), en, 'fillErr')).toBe('Enter a fee of $0 or more.');
    expect(errorText(api(422, 'invalid-side'), ko, 'fillErr')).toBe('매수 또는 매도를 선택하세요.');
    expect(errorText(api(422, 'invalid-price'), ko, 'fillErr')).toBe('0달러보다 큰 가격을 소수점 넷째 자리까지 입력하세요.');
    expect(errorText(api(422, 'invalid-fee'), ko, 'fillErr')).toBe('0달러 이상의 수수료를 입력하세요.');
  });

  it('a code with no copy under the prefix, or no prefix at all, keeps its code in a worded fallback', () => {
    expect(errorText(api(422, 'weird-code'), en, 'fillErr')).toBe('The request failed (weird-code).');
    expect(errorText(api(422, 'not-last'), en)).toBe('The request failed (not-last).');
    expect(errorText(api(404, 'http-404'), en)).toBe('The request failed (http-404).');
    expect(errorText(api(401, 'unauthorized'), en)).toBe('The request failed (unauthorized).');
  });

  it('a split hold code is worded as the split refusal under any prefix, and counts as a refusal', () => {
    for (const code of ['split-held', 'split-answered', 'split-fills-after', 'split-stale', 'split-answer-used', 'split-not-held']) {
      for (const prefix of [undefined, 'fillErr', 'vrErr', 'captureErr']) {
        expect(errorText(api(409, code), en, prefix)).toBe(en(`splitErr.${code}`));
        expect(errorText(api(409, code), ko, prefix)).toBe(ko(`splitErr.${code}`));
      }
      expect(isRefusal(api(409, code))).toBe(true);
    }
    expect(errorText(api(409, 'split-held'), en, 'fillErr')).toBe('The run is held for a split. Answer the split first.');
    expect(isRefusal(api(409, 'not-pending'))).toBe(false);
  });

  it('a 5xx status or an http-5xx code reads as a server problem', () => {
    const server = (code: string) =>
      `The server had a problem (${code}). Try again; if it keeps failing, check the server log.`;
    expect(errorText(api(500, 'http-500'), en)).toBe(server('http-500'));
    expect(errorText(api(502, 'http-502'), en, 'triggerErr')).toBe(server('http-502'));
    expect(errorText(api(500, 'apply-exploded'), en, 'fillErr')).toBe(server('apply-exploded'));
    expect(errorText(api(400, 'http-503'), en)).toBe(server('http-503'));
  });

  it('a server code cannot reach a catalog key outside its prefix', () => {
    expect(errorText(api(400, 'errNetwork'), en)).toBe('The request failed (errNetwork).');
    expect(errorText(api(400, 'not-last'), en, 'recalcErr')).toBe('The request failed (not-last).');
    expect(errorText(api(400, 'errNetwork'), en, 'fillErr')).toBe('The request failed (errNetwork).');
  });

  it('anything else keeps its own message', () => {
    expect(errorText(new Error('Check the values'), en, 'fillErr')).toBe('Check the values');
    expect(errorText('boom', en)).toBe('boom');
    expect(errorText(undefined, en)).toBe('undefined');
  });

  it('substitutes the code into prefixed copy', () => {
    const t = (key: string, params?: Record<string, string | number>) =>
      key === 'fillErr.stale' ? 'Stale ({code})'.replace('{code}', params ? String(params.code) : '{code}') : key;
    expect(errorText(api(409, 'stale'), t, 'fillErr')).toBe('Stale (stale)');
  });

  it('ko copy', () => {
    expect(errorText(new NetworkError('Failed to fetch'), ko)).toBe('서버에 연결할 수 없습니다. 연결을 확인하고 다시 시도하세요.');
    expect(errorText(api(503, 'http-503'), ko)).toBe(
      '서버에 문제가 발생했습니다 (http-503). 다시 시도하고, 계속 실패하면 서버 로그를 확인하세요.',
    );
    expect(errorText(api(409, 'weird-code'), ko)).toBe('요청에 실패했습니다 (weird-code).');
    expect(errorText(api(500, 'pipeline-error'), ko, 'triggerErr')).toBe(
      '아침 파이프라인이 런을 하나도 계획하지 못하고 중단되었습니다. 아래 시스템 알림을 확인하세요.',
    );
  });
});

// One helper words every failed request. A screen that formats the caught value itself
// brings back the browser's "Failed to fetch"; api.call.ts only stores that text on NetworkError.
describe('raw error text', () => {
  it('no screen formats a caught error by hand', async () => {
    const src = `${import.meta.dir}/`;
    const raw = /\b(err|e|error)\.message\b|String\((err|e|error)\)|=== key \? err\./;
    const offenders: string[] = [];
    for (const file of new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: src })) {
      if (/\.test\.tsx?$/.test(file) || file.startsWith('testing/') || file === 'api.call.ts' || file === 'errortext.ts') continue;
      if (raw.test(await Bun.file(src + file).text())) offenders.push(file);
    }
    expect(offenders.sort()).toEqual([]);
  });
});

describe('errorText of a closed run', () => {
  it('words a 409 run-closed of every owner write on any screen prefix, in both languages', () => {
    const err = api(409, 'run-closed');
    for (const prefix of [undefined, 'recalcErr', 'captureErr']) {
      expect(errorText(err, en, prefix)).toBe(en('fillErr.run-closed'));
      expect(errorText(err, ko, prefix)).toBe(ko('fillErr.run-closed'));
    }
  });

  it('words a 409 run-closed of an edit, a delete and a move, in both languages', () => {
    const err = api(409, 'run-closed');
    expect(errorText(err, en, 'fillErr')).toBe('This run is closed: its books can no longer be changed.');
    expect(errorText(err, ko, 'fillErr')).toBe('이 런은 종료되어 장부를 더 이상 바꿀 수 없습니다.');
    expect(moveErrorText(err, en)).toBe(en('fillErr.run-closed'));
    expect(moveErrorText(err, ko)).toBe(ko('fillErr.run-closed'));
  });
});

describe('moveErrorText', () => {
  it('words the move refusals under moveErr.*, in both languages', () => {
    for (const code of ['mixed-buckets', 'same-bucket', 'invalid-bucket', 'move-planned-since', 'no-fill', 'invalid-body']) {
      expect(moveErrorText(api(code === 'invalid-body' ? 400 : 422, code), en)).toBe(en(`moveErr.${code}`));
      expect(moveErrorText(api(422, code), ko)).toBe(ko(`moveErr.${code}`));
      expect(en(`moveErr.${code}`)).not.toBe(`moveErr.${code}`);
    }
  });

  it("falls back to the fill dialog's words for a replay code, the split words for a hold, and the generic line otherwise", () => {
    expect(moveErrorText(api(422, 'bucket-not-held'), en)).toBe('This bucket is not currently held.');
    expect(moveErrorText(api(409, 'split-answered'), en)).toBe(en('splitErr.split-answered'));
    expect(moveErrorText(api(422, 'weird-code'), en)).toBe('The request failed (weird-code).');
    expect(moveErrorText(new NetworkError('x'), en)).toBe(en('errNetwork'));
  });
});

describe('codeText', () => {
  it('words a bare code with the first prefix that has it, a space in the code read as a hyphen', () => {
    expect(codeText(en, 'vr-too-large', ['vrErr', 'pendingErr'])).toBe(en('vrErr.vr-too-large'));
    expect(codeText(en, 'pending-day-held', ['vrErr', 'pendingErr'])).toBe(en('pendingErr.pending-day-held'));
    expect(codeText(en, 'not found', ['ibErr', 'pendingErr'])).toBe(en('pendingErr.not-found'));
    expect(codeText(ko, 'invalid-body', ['ibErr', 'pendingErr'])).toBe(ko('pendingErr.invalid-body'));
    // The first prefix wins when two catalogs have the code.
    expect(codeText(en, 'invalid-price', ['ibErr', 'vrErr'])).toBe(en('ibErr.invalid-price'));
    expect(codeText(en, 'invalid-price', ['vrErr', 'ibErr'])).toBe(en('vrErr.invalid-price'));
  });

  it('fills the placeholders of the code\'s own words from the params', () => {
    expect(codeText(en, 'ib-settle-oldest-first', ['ibErr'], { day: '2026-12-10' })).toBe('Settle 2026-12-10 first: assumed days are settled oldest first.');
    expect(codeText(en, 'ib-run-closed-after', ['ibErr'], { date: '2026-12-09' })).toBe('This run was closed on 2026-12-09: nothing dated after that day can be booked or changed.');
  });

  it('falls back to the words every screen shares, then to the code in a worded fallback', () => {
    expect(codeText(en, 'split-held', ['vrErr', 'pendingErr'])).toBe(en('splitErr.split-held'));
    expect(codeText(en, 'run-closed', ['vrErr', 'pendingErr'])).toBe(en('fillErr.run-closed'));
    expect(codeText(en, 'some-new-code', ['ibErr', 'pendingErr'])).toBe('The request failed (some-new-code).');
    expect(codeText(en, 'some-new-code', [])).toBe('The request failed (some-new-code).');
  });
});
