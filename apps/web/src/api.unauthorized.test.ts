import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { ApiError, createApi, getToken, setToken } from './api';
import type { Http } from './api';

GlobalRegistrator.register();

afterAll(() => {
  GlobalRegistrator.unregister();
});

const answer = (status: number, error: string): Http => async () =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

describe('a 401 from any request', () => {
  let hashChanges: number;
  const onHash = () => {
    hashChanges += 1;
  };

  beforeEach(async () => {
    setToken('stale-token');
    window.location.hash = '#/mr';
    await new Promise((r) => setTimeout(r, 0));
    hashChanges = 0;
    window.addEventListener('hashchange', onHash);
  });

  afterEach(() => {
    window.removeEventListener('hashchange', onHash);
    setToken(null);
    window.location.hash = '';
  });

  const rejection = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

  test('a mutation clears the token, goes to the login page and still rejects', async () => {
    const api = createApi(answer(401, 'unauthorized'), { getToken: () => 'stale-token' });
    const err = await rejection(api.setRunStatus(1, 'paused'));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
    expect(getToken()).toBeNull();
    expect(window.location.hash).toBe('#/login');
  });

  test('a screenshot upload does the same', async () => {
    const api = createApi(answer(401, 'unauthorized'), { getToken: () => 'stale-token' });
    const err = await rejection(api.uploadCapture(new File(['x'], 'a.png', { type: 'image/png' }), { runId: 1 }));
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
    expect(getToken()).toBeNull();
    expect(window.location.hash).toBe('#/login');
  });

  test('a read does the same', async () => {
    const api = createApi(answer(401, 'unauthorized'), { getToken: () => 'stale-token' });
    await rejection(api.listRuns());
    expect(getToken()).toBeNull();
    expect(window.location.hash).toBe('#/login');
  });

  test('several at once go to the login page once', async () => {
    const api = createApi(answer(401, 'unauthorized'), { getToken: () => 'stale-token' });
    await Promise.all([rejection(api.listRuns()), rejection(api.setRunStatus(1, 'paused')), rejection(api.listFills(1))]);
    await new Promise((r) => setTimeout(r, 0));
    expect(window.location.hash).toBe('#/login');
    expect(hashChanges).toBe(1);
  });

  test('a 401 for a request sent before a fresh sign-in leaves the new session alone', async () => {
    let answerOld!: () => void;
    const http: Http = (_url, init) =>
      new Promise((resolve) => {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer stale-token');
        answerOld = () => resolve(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }));
      });
    const api = createApi(http);
    const pending = rejection(api.listRuns());
    setToken('fresh-token');
    answerOld();
    expect(await pending).toMatchObject({ status: 401 });
    expect(getToken()).toBe('fresh-token');
    expect(window.location.hash).toBe('#/mr');
  });

  test('another failure leaves the token and the page', async () => {
    const api = createApi(answer(422, 'invalid-fill'), { getToken: () => 'stale-token' });
    await rejection(api.setRunStatus(1, 'paused'));
    expect(getToken()).toBe('stale-token');
    expect(window.location.hash).toBe('#/mr');
  });

  test('the sign-in refusal (wrong password) keeps the token and the page, and rejects as before', async () => {
    const api = createApi(answer(401, 'invalid password'), { getToken: () => null });
    const err = await rejection(api.login('nope'));
    expect(err).toMatchObject({ status: 401, code: 'invalid password' });
    expect(getToken()).toBe('stale-token');
    expect(window.location.hash).toBe('#/mr');
  });
});
