import { describe, expect, it } from 'bun:test';

import { mrRunHash, parseHash } from './routes';

describe('parseHash', () => {
  it('parses the dashboard and the landing hashes', () => {
    for (const h of ['', '#', '#/', '#/dashboard']) expect(parseHash(h)).toStrictEqual({ page: 'dashboard' });
    expect(parseHash('#/dashboard/x')).toStrictEqual({ page: 'notFound', hash: '#/dashboard/x' });
  });

  it('mr addresses', () => {
    expect(parseHash('#/mr')).toStrictEqual({ page: 'mrRuns' });
    expect(parseHash('#/mr/4')).toStrictEqual({ page: 'mrRun', id: 4 });
    expect(parseHash('#/mr/3?tab=notifications&notice=12')).toStrictEqual({ page: 'mrRun', id: 3, tab: 'notifications', notice: 12 });
    expect(parseHash('#/mr/pending')).toStrictEqual({ page: 'mrPending' });
    expect(parseHash('#/mr/vision-review')).toStrictEqual({ page: 'visionReview', strategy: 'mr' });
    expect(parseHash('#/mr/sim')).toStrictEqual({ page: 'mrSim' });
    expect(parseHash('#/mr/sim/7')).toStrictEqual({ page: 'mrSimRun', id: 7 });
    for (const h of ['#/mr/abc', '#/mr/0', '#/mr/pending/x', '#/mr/vision-review/x', '#/mr/sim/7/x', '#/mr/sim/abc']) expect(parseHash(h).page).toBe('notFound');
  });

  it('reads the pending tab from a run link', () => {
    expect(parseHash('#/mr/3?tab=pending')).toStrictEqual({ page: 'mrRun', id: 3, tab: 'pending' });
    expect(parseHash('#/mr/3?tab=pending&notice=5')).toStrictEqual({ page: 'mrRun', id: 3, tab: 'pending' });
  });

  it('reads the notifications tab and the notice id from a run link', () => {
    expect(parseHash('#/mr/3?tab=notifications')).toStrictEqual({ page: 'mrRun', id: 3, tab: 'notifications' });
  });

  it('ignores an unknown tab, a malformed notice, and a notice without the tab', () => {
    for (const q of ['tab=bogus&notice=12', 'notice=12', 'tab=', '']) {
      expect(parseHash(`#/mr/3?${q}`)).toStrictEqual({ page: 'mrRun', id: 3 });
    }
    for (const n of ['abc', '0', '-1', '1e3', '1.5', '']) {
      expect(parseHash(`#/mr/3?tab=notifications&notice=${n}`)).toStrictEqual({ page: 'mrRun', id: 3, tab: 'notifications' });
    }
  });

  it('keeps each of the run tabs, and no other value', () => {
    for (const tab of ['orders', 'fills', 'history'] as const) {
      expect(parseHash(`#/mr/3?tab=${tab}`)).toStrictEqual({ page: 'mrRun', id: 3, tab });
    }
    for (const q of ['tab=bogus', 'tab=Fills']) expect(parseHash(`#/mr/3?${q}`)).toStrictEqual({ page: 'mrRun', id: 3 });
    expect(parseHash('#/mr/3?tab=fills&notice=5')).toStrictEqual({ page: 'mrRun', id: 3, tab: 'fills' });
  });

  it('writes the address of a run page, with and without a tab', () => {
    expect(mrRunHash(3)).toBe('#/mr/3');
    expect(mrRunHash(3, 'orders')).toBe('#/mr/3?tab=orders');
  });

  it('other mr pages ignore the query', () => {
    expect(parseHash('#/mr/pending?tab=notifications&notice=1')).toStrictEqual({ page: 'mrPending' });
    expect(parseHash('#/mr?tab=notifications')).toStrictEqual({ page: 'mrRuns' });
  });

  it('vr and ib sections', () => {
    expect(parseHash('#/vr/pending')).toStrictEqual({ page: 'vrPending' });
    expect(parseHash('#/vr/vision-review')).toStrictEqual({ page: 'visionReview', strategy: 'vr' });
    expect(parseHash('#/vr/vision-review?tab=pending')).toStrictEqual({ page: 'visionReview', strategy: 'vr' });
    expect(parseHash('#/vr/sim')).toStrictEqual({ page: 'unavailable', strategy: 'vr', section: 'sim' });
    expect(parseHash('#/ib/pending')).toStrictEqual({ page: 'ibPending' });
    expect(parseHash('#/ib/vision-review')).toStrictEqual({ page: 'visionReview', strategy: 'ib' });
    expect(parseHash('#/ib/vision-review?tab=pending')).toStrictEqual({ page: 'visionReview', strategy: 'ib' });
    expect(parseHash('#/ib/sim')).toStrictEqual({ page: 'ibSim' });
    expect(parseHash('#/ib/sim?again=12')).toStrictEqual({ page: 'ibSim', again: 12 });
    expect(parseHash('#/ib/sim?again=x')).toStrictEqual({ page: 'ibSim' });
    expect(parseHash('#/ib/sim/12')).toStrictEqual({ page: 'ibSimRun', id: 12 });
    expect(parseHash('#/ib/sim/x').page).toBe('notFound');
    expect(parseHash('#/ib/sim/12/x').page).toBe('notFound');
    expect(parseHash('#/vr/7?tab=pending')).toStrictEqual({ page: 'vrRun', id: 7, tab: 'pending' });
    for (const h of ['#/vr/sim/3', '#/vr/pending/x', '#/ib/pending/x', '#/ib/vision-review/x', '#/vr/vision-review/x']) expect(parseHash(h).page).toBe('notFound');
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

  it('an IB run link reads the pending tab and ignores any other query', () => {
    expect(parseHash('#/ib/3?tab=pending')).toStrictEqual({ page: 'ibRun', id: 3, tab: 'pending' });
    for (const q of ['tab=bogus', 'tab=log', 'tab=notifications', 'tab=', 'tab=Pending', 'notice=3', '']) {
      expect(parseHash(`#/ib/3?${q}`)).toStrictEqual({ page: 'ibRun', id: 3 });
    }
    expect(parseHash('#/ib?tab=pending')).toStrictEqual({ page: 'ibRuns' });
    expect(parseHash('#/ib/pending?tab=pending')).toStrictEqual({ page: 'ibPending' });
    expect(parseHash('#/ib/abc?tab=pending')).toStrictEqual({ page: 'notFound', hash: '#/ib/abc?tab=pending' });
  });

  it('rejects malformed IB routes', () => {
    for (const hash of ['#/ib/abc', '#/ib/0', '#/ib/1/x', '#/ib/-2', '#/ib/1.5']) {
      expect(parseHash(hash)).toStrictEqual({ page: 'notFound', hash });
    }
  });

  it('old first segments are not pages any more', () => {
    for (const h of ['#/runs', '#/runs/4', '#/pending', '#/vision-review', '#/sim', '#/sim/7']) expect(parseHash(h).page).toBe('notFound');
  });

  it('settings addresses: the bare one is Screenshot AI, the others name their section', () => {
    expect(parseHash('#/settings')).toStrictEqual({ page: 'settings', section: 'vision' });
    for (const section of ['vision', 'telegram', 'market', 'accounts'] as const) {
      expect(parseHash(`#/settings/${section}`)).toStrictEqual({ page: 'settings', section });
    }
    for (const h of ['#/settings/x', '#/settings/vision/x']) expect(parseHash(h).page).toBe('notFound');
  });
});
