import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from '../../../api';
import type { ApiErrorCode } from '../../../api';
import { lookup } from '../../../i18n/catalog';
import { simErrorText } from './simerrors';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);

describe('simErrorText', () => {
  test.each([
    [
      'market-data:http',
      'The price provider returned an error or could not be reached. Try again in a moment.',
    ],
    [
      'market-data:no-data',
      'The price provider has no prices for this ticker and date range. Check the ticker spelling.',
    ],
    ['not-enough-bars', 'This date range has fewer than two trading days to simulate. Widen it.'],
    ['not-found', 'This simulation no longer exists.'],
    ['sim-finalized', 'This simulation is already saved and can no longer be changed.'],
  ])('maps %s to words', (code, text) => {
    expect(simErrorText(new ApiError(502, code as ApiErrorCode), en)).toBe(text);
  });

  test('any http-5xx fallback reads as a server error with its code', () => {
    expect(simErrorText(new ApiError(500, 'http-500'), en)).toBe('The server hit an error (http-500). Try again.');
    expect(simErrorText(new ApiError(503, 'http-503'), en)).toBe('The server hit an error (http-503). Try again.');
  });

  test('unknown codes fall back to the raw code', () => {
    expect(simErrorText(new ApiError(502, 'market-data:upstream' as ApiErrorCode), en)).toBe(
      'The request failed (market-data:upstream).',
    );
    expect(simErrorText(new ApiError(500, 'internal' as ApiErrorCode), en)).toBe('The request failed (internal).');
    expect(simErrorText(new ApiError(400, 'invalid from' as ApiErrorCode), en)).toBe(
      'The request failed (invalid from).',
    );
    expect(simErrorText(new ApiError(404, 'http-404'), en)).toBe('The request failed (http-404).');
  });

  test('a free-text code that equals a catalog key is not looked up', () => {
    expect(simErrorText(new ApiError(500, 'simErr.server' as ApiErrorCode), en)).toBe(
      'The request failed (simErr.server).',
    );
  });

  test('a non-API error shows its message', () => {
    expect(simErrorText(new Error('offline'), en)).toBe('offline');
  });

  test('an unreachable server reads as a connection problem', () => {
    expect(simErrorText(new NetworkError('Failed to fetch'), en)).toBe(
      'Could not reach the server. Check the connection and try again.',
    );
  });

  test('anything else is stringified', () => {
    expect(simErrorText('boom', en)).toBe('boom');
  });
});
