import { describe, expect, it } from 'bun:test';
import type { SettingsDto } from './api.types';
import { dropSent, groupChanges, savedFields } from './settingsdraft';

const d = {
  visionBaseUrl: '',
  visionModel: 'm',
  digestLang: 'en',
  visionTimeoutSec: 60,
  hasVisionApiKey: false,
  defaultCostPpm: 700,
  barTickers: ['TQQQ', 'SOXL'],
} as unknown as SettingsDto;

describe('settings draft', () => {
  it('reads the saved fields as input text', () => {
    expect(savedFields(d)).toMatchObject({ visionModel: 'm', visionTimeoutSec: '60', visionApiKey: '', barTickers: 'TQQQ, SOXL' });
  });

  it('sends only the group fields that differ from the saved ones', () => {
    expect(groupChanges('vision', d, { visionTimeoutSec: '90', digestLang: 'ko' })).toEqual({ visionTimeoutSec: 90 });
    expect(groupChanges('telegram', d, { digestLang: 'ko', visionModel: 'x' })).toEqual({ digestLang: 'ko' });
    expect(groupChanges('tickers', d, { barTickers: 'spy' })).toEqual({ barTickers: 'spy' });
  });

  it('sends nothing for a value put back, and an empty text for a cleared one', () => {
    expect(groupChanges('vision', d, { visionModel: 'm', visionApiKey: '' })).toEqual({});
    expect(groupChanges('vision', d, { visionModel: '' })).toEqual({ visionModel: '' });
  });

  it('sends a typed key', () => {
    expect(groupChanges('vision', d, { visionApiKey: 'k' })).toEqual({ visionApiKey: 'k' });
  });

  it('drops the sent fields of the group that still hold the sent value', () => {
    expect(dropSent('vision', { visionModel: 'b', visionApiKey: 'k', digestLang: 'ko' }, { visionModel: 'a', visionApiKey: 'k' }))
      .toEqual({ visionModel: 'b', digestLang: 'ko' });
  });
});
