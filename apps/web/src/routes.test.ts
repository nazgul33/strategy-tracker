import { describe, expect, it } from 'bun:test';

import { parseHash, redirectFor } from './routes';

describe('parseHash', () => {
  it('parses the dashboard and the landing hashes', () => {
    for (const h of ['', '#', '#/', '#/dashboard']) expect(parseHash(h)).toStrictEqual({ page: 'dashboard' });
    expect(parseHash('#/dashboard/x')).toStrictEqual({ page: 'notFound', hash: '#/dashboard/x' });
  });

  it('mr addresses', () => {
    expect(parseHash('#/mr')).toStrictEqual({ page: 'runs' });
    expect(parseHash('#/mr/4')).toStrictEqual({ page: 'run', id: 4 });
    expect(parseHash('#/mr/3?tab=notifications&notice=12')).toStrictEqual({ page: 'run', id: 3, tab: 'notifications', notice: 12 });
    expect(parseHash('#/mr/pending')).toStrictEqual({ page: 'pending' });
    expect(parseHash('#/mr/vision-review')).toStrictEqual({ page: 'visionReview' });
    expect(parseHash('#/mr/sim')).toStrictEqual({ page: 'sim' });
    expect(parseHash('#/mr/sim/7')).toStrictEqual({ page: 'simRun', id: 7 });
    for (const h of ['#/mr/abc', '#/mr/0', '#/mr/pending/x', '#/mr/vision-review/x', '#/mr/sim/7/x', '#/mr/sim/abc']) expect(parseHash(h).page).toBe('notFound');
  });

  it('reads the notifications tab and the notice id from a run link', () => {
    expect(parseHash('#/mr/3?tab=notifications')).toStrictEqual({ page: 'run', id: 3, tab: 'notifications' });
  });

  it('ignores an unknown tab, a malformed notice, and a notice without the tab', () => {
    for (const q of ['tab=bogus&notice=12', 'notice=12', 'tab=', '']) {
      expect(parseHash(`#/mr/3?${q}`)).toStrictEqual({ page: 'run', id: 3 });
    }
    for (const n of ['abc', '0', '-1', '1e3', '1.5', '']) {
      expect(parseHash(`#/mr/3?tab=notifications&notice=${n}`)).toStrictEqual({ page: 'run', id: 3, tab: 'notifications' });
    }
  });

  it('other mr pages ignore the query', () => {
    expect(parseHash('#/mr/pending?tab=notifications&notice=1')).toStrictEqual({ page: 'pending' });
    expect(parseHash('#/mr?tab=notifications')).toStrictEqual({ page: 'runs' });
  });

  it('vr and ib sections', () => {
    expect(parseHash('#/vr/pending')).toStrictEqual({ page: 'vrPending' });
    expect(parseHash('#/vr/vision-review')).toStrictEqual({ page: 'unavailable', strategy: 'vr', section: 'visionReview' });
    expect(parseHash('#/vr/sim')).toStrictEqual({ page: 'unavailable', strategy: 'vr', section: 'sim' });
    expect(parseHash('#/ib/pending')).toStrictEqual({ page: 'unavailable', strategy: 'ib', section: 'pending' });
    expect(parseHash('#/ib/vision-review')).toStrictEqual({ page: 'unavailable', strategy: 'ib', section: 'visionReview' });
    expect(parseHash('#/ib/sim')).toStrictEqual({ page: 'unavailable', strategy: 'ib', section: 'sim' });
    expect(parseHash('#/vr/7?tab=pending')).toStrictEqual({ page: 'vrRun', id: 7, tab: 'pending' });
    for (const h of ['#/vr/sim/3', '#/ib/pending/x']) expect(parseHash(h).page).toBe('notFound');
  });

  it('parses the VR routes', () => {
    expect(parseHash('#/vr')).toStrictEqual({ page: 'vrRuns' });
    expect(parseHash('#/vr/3')).toStrictEqual({ page: 'vrRun', id: 3 });
  });

  it('a VR run link ignores any other query', () => {
    for (const q of ['tab=bogus', 'tab=notifications', 'tab=', 'tab=Pending', 'notice=3', '']) {
      expect(parseHash(`#/vr/7?${q}`)).toStrictEqual({ page: 'vrRun', id: 7 });
    }
    expect(parseHash('#/vr?tab=pending')).toStrictEqual({ page: 'vrRuns' });
    expect(parseHash('#/vr/abc?tab=pending')).toStrictEqual({ page: 'notFound', hash: '#/vr/abc?tab=pending' });
  });

  it('rejects malformed VR routes', () => {
    for (const hash of ['#/vr/abc', '#/vr/0', '#/vr/1/x']) {
      expect(parseHash(hash)).toStrictEqual({ page: 'notFound', hash });
    }
  });

  it('parses the IB routes', () => {
    expect(parseHash('#/ib')).toStrictEqual({ page: 'ibRuns' });
    expect(parseHash('#/ib/3')).toStrictEqual({ page: 'ibRun', id: 3 });
  });

  it('IB routes ignore the query', () => {
    expect(parseHash('#/ib?tab=log')).toStrictEqual({ page: 'ibRuns' });
    expect(parseHash('#/ib/3?tab=pending')).toStrictEqual({ page: 'ibRun', id: 3 });
  });

  it('rejects malformed IB routes', () => {
    for (const hash of ['#/ib/abc', '#/ib/0', '#/ib/1/x', '#/ib/-2', '#/ib/1.5']) {
      expect(parseHash(hash)).toStrictEqual({ page: 'notFound', hash });
    }
  });

  it('old first segments are not pages any more', () => {
    for (const h of ['#/runs', '#/runs/4', '#/pending', '#/vision-review', '#/sim', '#/sim/7']) expect(parseHash(h).page).toBe('notFound');
  });
});

describe('redirectFor', () => {
  it('rewrites an old address to its strategy-first one, query kept', () => {
    expect(redirectFor('#/runs')).toBe('#/mr');
    expect(redirectFor('#/runs/4')).toBe('#/mr/4');
    expect(redirectFor('#/runs/3?tab=notifications&notice=12')).toBe('#/mr/3?tab=notifications&notice=12');
    expect(redirectFor('#/pending')).toBe('#/mr/pending');
    expect(redirectFor('#/vision-review')).toBe('#/mr/vision-review');
    expect(redirectFor('#/sim')).toBe('#/mr/sim');
    expect(redirectFor('#/sim/7')).toBe('#/mr/sim/7');
  });

  it('leaves every other hash alone', () => {
    for (const h of ['', '#/dashboard', '#/mr', '#/vr/5', '#/ib', '#/settings', '#/login', '#/nope']) expect(redirectFor(h)).toBeNull();
  });
});
