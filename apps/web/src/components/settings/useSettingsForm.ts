import { useRef, useState } from 'react';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { ApiError, api } from '../../api';
import type { SettingsDto } from '../../api.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import {
  GROUP_FIELDS,
  dropSent,
  groupChanges,
  savedFields,
  type SettingsChanges,
  type SettingsDraft,
  type SettingsFields,
  type SettingsGroup,
} from '../../settingsdraft';
import { useAsync } from '../hooks';

export interface GroupStatus {
  notice: string | null;
  error: string | null;
}

export interface SettingsForm {
  data: SettingsDto | undefined;
  loading: boolean;
  error: string | undefined;
  /** the draft over the saved fields */
  values: SettingsFields;
  set(field: keyof SettingsFields, value: string): void;
  changes(group: SettingsGroup): SettingsChanges;
  dirty(group: SettingsGroup): boolean;
  status(group: SettingsGroup): GroupStatus;
  /** one request at a time for all groups */
  busy: SettingsGroup | null;
  save(group: SettingsGroup): Promise<void>;
  discard(group: SettingsGroup): void;
  removeKey(): Promise<void>;
  /** drops the success notices; errors stay */
  clearNotices(): void;
}

const timeoutRange = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };
const GROUPS = Object.keys(GROUP_FIELDS) as SettingsGroup[];
const NO_STATUS: GroupStatus = { notice: null, error: null };
const EMPTY_FIELDS: SettingsFields = { visionBaseUrl: '', visionModel: '', visionApiKey: '', visionTimeoutSec: '', digestLang: '', barTickers: '' };

const groupOf = (field: keyof SettingsFields): SettingsGroup => GROUPS.find((g) => GROUP_FIELDS[g].includes(field))!;

/**
 * The settings page's draft, one Save per group. A save sends its group's changed fields only; once the settings are read again it
 * drops just the sent fields that still hold what was sent, so another group's draft and a value typed meanwhile stay.
 */
export function useSettingsForm(onSaved: () => void): SettingsForm {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getSettings(), []);
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [statuses, setStatuses] = useState<Partial<Record<SettingsGroup, GroupStatus>>>({});
  const [busy, setBusy] = useState<SettingsGroup | null>(null);
  const running = useRef(false);

  const values: SettingsFields = { ...(data ? savedFields(data) : EMPTY_FIELDS), ...draft };
  const status = (group: SettingsGroup): GroupStatus => statuses[group] ?? NO_STATUS;
  const setStatus = (group: SettingsGroup, next: GroupStatus) => setStatuses((s) => ({ ...s, [group]: next }));
  const changes = (group: SettingsGroup): SettingsChanges => (data ? groupChanges(group, data, draft) : {});

  const errorMessage = (err: unknown): string => {
    const code: string | null = err instanceof ApiError ? err.code : null;
    if (code === 'invalid barTickers') return t('settings.barTickersInvalid');
    if (code === 'invalid visionTimeoutSec') return t('settingsErr.invalid visionTimeoutSec', timeoutRange);
    return errorText(err, t, 'settingsErr');
  };

  // The one place a request runs: re-entry is refused, and the group's notice and error are replaced by what this one says.
  async function send(group: SettingsGroup, body: SettingsChanges, notice: string, afterReload?: () => void) {
    if (running.current) return;
    running.current = true;
    setBusy(group);
    setStatus(group, NO_STATUS);
    try {
      await api.saveSettings(body);
      await reload();
      afterReload?.();
      setStatus(group, { notice, error: null });
    } catch (err) {
      setStatus(group, { notice: null, error: errorMessage(err) });
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  return {
    data,
    loading,
    error,
    values,
    set(field, value) {
      setDraft((prev) => ({ ...prev, [field]: value }));
      setStatus(groupOf(field), NO_STATUS);
    },
    changes,
    dirty: (group) => Object.keys(changes(group)).length > 0,
    status,
    busy,
    async save(group) {
      const body = changes(group);
      if (running.current || Object.keys(body).length === 0) return;
      const sent = draft;
      await send(group, body, t('settingsSaved'), () => {
        setDraft((prev) => dropSent(group, prev, sent));
        onSaved();
      });
    },
    discard(group) {
      setDraft((prev) => {
        const next = { ...prev };
        for (const field of GROUP_FIELDS[group]) delete next[field];
        return next;
      });
      setStatus(group, NO_STATUS);
    },
    removeKey: () => send('vision', { visionApiKey: null }, t('settingsKeyRemoved')),
    clearNotices() {
      setStatuses((s) => Object.fromEntries(Object.entries(s).map(([g, v]) => [g, { ...v, notice: null }])));
    },
  };
}
