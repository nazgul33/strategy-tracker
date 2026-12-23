import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import type { api } from './api';
import type { SettingsDto } from './api.types';

/** The seconds a vision request may take, as the hint and the refusal word them. */
export const timeoutRange = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };

export type SettingsGroup = 'vision' | 'telegram' | 'tickers';

/** Every field as its input's text; visionApiKey is '' until typed. */
export interface SettingsFields {
  visionBaseUrl: string;
  visionModel: string;
  visionApiKey: string;
  visionTimeoutSec: string;
  digestLang: string;
  barTickers: string;
}

export type SettingsDraft = Partial<SettingsFields>;
export type SettingsChanges = Parameters<typeof api.saveSettings>[0];

export const GROUP_FIELDS: Record<SettingsGroup, readonly (keyof SettingsFields)[]> = {
  vision: ['visionBaseUrl', 'visionModel', 'visionApiKey', 'visionTimeoutSec'],
  telegram: ['digestLang'],
  tickers: ['barTickers'],
};

export function savedFields(d: SettingsDto): SettingsFields {
  return {
    visionBaseUrl: d.visionBaseUrl,
    visionModel: d.visionModel,
    visionApiKey: '',
    visionTimeoutSec: String(d.visionTimeoutSec),
    digestLang: d.digestLang,
    barTickers: d.barTickers.join(', '),
  };
}

/** What a save of the group sends: the group's typed fields that differ from the saved ones. */
export function groupChanges(group: SettingsGroup, d: SettingsDto, draft: SettingsDraft): SettingsChanges {
  const saved = savedFields(d);
  const changes: SettingsChanges = {};
  for (const field of GROUP_FIELDS[group]) {
    const typed = draft[field];
    if (typed === undefined || typed === saved[field]) continue;
    if (field === 'visionTimeoutSec') changes.visionTimeoutSec = Number(typed);
    else if (field === 'visionApiKey') changes.visionApiKey = typed;
    else changes[field] = typed;
  }
  return changes;
}

/** The draft without the group's fields that still hold the value in `sent`. */
export function dropSent(group: SettingsGroup, draft: SettingsDraft, sent: SettingsDraft): SettingsDraft {
  const next = { ...draft };
  for (const field of GROUP_FIELDS[group]) {
    if (next[field] === sent[field]) delete next[field];
  }
  return next;
}
