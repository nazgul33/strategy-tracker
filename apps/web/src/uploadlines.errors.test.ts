import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { CaptureEventDto } from './api';
import { t, VISION, outcome, view } from './testing/uploadlines';
import { uploadErrorLines, uploadItemLines, uploadRetryable } from './uploadlines';

describe('uploadErrorLines', () => {
  test('request failures', () => {
    expect(view(uploadErrorLines(new NetworkError('x'), t))).toEqual([
      {
        tone: 'error',
        depth: 0,
        text: 'The connection dropped before the server answered. The capture may still have completed — check Pending before uploading again.',
        href: undefined,
      },
    ]);
    expect(view(uploadErrorLines(new ApiError(503, 'vision-not-configured'), t))).toEqual([
      {
        tone: 'error',
        depth: 0,
        text: 'Vision is not set up: set the vision base URL and model in Settings, then upload the screenshot again.',
        href: '#/settings/vision',
      },
    ]);
    expect(view(uploadErrorLines(new ApiError(409, 'split-held'), t))).toEqual([
      { tone: 'error', depth: 0, text: 'The run is held for a split. Answer the split first.', href: undefined },
    ]);
    expect(view(uploadErrorLines(new ApiError(409, 'account-run'), t))).toEqual([
      { tone: 'error', depth: 0, text: 'This run gets its fills from its broker account: screenshots are off.', href: undefined },
    ]);
    expect(view(uploadErrorLines(new ApiError(413, 'image-too-large'), t))).toEqual([
      { tone: 'error', depth: 0, text: 'This image is larger than 8 MB.', href: undefined },
    ]);
    expect(view(uploadErrorLines(new ApiError(500, 'capture-failed'), t))).toEqual([
      {
        tone: 'error',
        depth: 0,
        text: 'The server failed while reading this screenshot. Fills from part of it may already be in Pending — check there before uploading it again.',
        href: undefined,
      },
    ]);
  });

  test('a proxy answer without a JSON body, and a run that went away', () => {
    const text = (err: unknown) => uploadErrorLines(err, t).map((l) => l.text);
    expect(text(new ApiError(413, 'http-413'))).toEqual([
      'The upload was refused as too large before it reached the tracker. Images up to 8 MB are accepted, so a proxy in front of the server may have a lower limit.',
    ]);
    expect(text(new ApiError(502, 'http-502'))).toEqual([
      'The server did not answer. The capture may still have completed — check Pending before uploading again.',
    ]);
    expect(text(new ApiError(504, 'http-504'))).toEqual([
      'The server did not answer in time. The capture may still have completed — check Pending before uploading again.',
    ]);
    expect(text(new ApiError(404, 'no-run'))).toEqual(['This run no longer exists.']);
  });

  test('uploadItemLines prefers the error, else flattens the events', () => {
    expect(uploadItemLines({ error: new ApiError(413, 'image-too-large') }, t).map((l) => l.text)).toEqual(['This image is larger than 8 MB.']);
    expect(
      uploadItemLines({ events: [{ type: 'no-run', ticker: 'AAPL', strategy: 'mr' }, { type: 'ambiguous', ticker: 'TSLA', strategy: 'vr' }] }, t).map((l) => l.text),
    ).toEqual(['AAPL: no active MR run.', 'TSLA: several active VR runs — open the run you mean and upload from its page.']);
    expect(uploadItemLines({}, t)).toEqual([]);
  });
});

describe('uploadItemLines for a file that was not sent', () => {
  test('says so', () => {
    expect(uploadItemLines({ state: 'unsent' }, t).map((l) => ({ tone: l.tone, text: l.text }))).toEqual([
      { tone: 'info', text: 'Not sent — the upload was stopped before this file.' },
    ]);
  });
});

describe('uploadRetryable', () => {
  const timeout: CaptureEventDto = { type: 'bad-extract', reason: 'http', detail: 'vision timed out', vision: VISION };

  test('a dropped connection, a server error, a malformed answer and a vision timeout can be sent again', () => {
    expect(uploadRetryable({ error: new NetworkError('Failed to fetch') })).toBe(true);
    expect(uploadRetryable({ error: new ApiError(502, 'http-502') })).toBe(true);
    expect(uploadRetryable({ error: new ApiError(500, 'http-500') })).toBe(true);
    expect(uploadRetryable({ error: new ApiError(200, 'http-200') })).toBe(true);
    expect(uploadRetryable({ events: [timeout] })).toBe(true);
  });

  test('a refusal the service gave as a reply, a setup problem and a read file cannot', () => {
    expect(uploadRetryable({ error: new ApiError(422, 'image-too-large') })).toBe(false);
    expect(uploadRetryable({ error: new ApiError(413, 'image-too-large') })).toBe(false);
    expect(uploadRetryable({ error: new ApiError(401, 'unauthorized') })).toBe(false);
    expect(uploadRetryable({ error: new ApiError(503, 'vision-not-configured') })).toBe(false);
    expect(uploadRetryable({ error: new ApiError(409, 'account-run') })).toBe(false);
    expect(uploadRetryable({ events: [{ type: 'bad-extract', reason: 'http', detail: 'status 401', vision: VISION }] })).toBe(false);
    expect(uploadRetryable({ events: [outcome('duplicate')] })).toBe(false);
    expect(uploadRetryable({ events: [] })).toBe(false);
    expect(uploadRetryable({ state: 'unsent' })).toBe(false);
  });
});
