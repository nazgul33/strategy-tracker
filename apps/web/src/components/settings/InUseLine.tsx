import type { SettingSource } from '../../api.types';
import { useT } from '../../i18n';

// `none` has no name here: a field with nothing behind it reads settingsInUseNone
const SOURCE_KEYS = { settings: 'upload.visionSourceSettings', env: 'upload.visionSourceEnv' } as const;

export type SettingNow = { value: string | null; source: SettingSource } | undefined;

export function useSourceName() {
  const t = useT();
  return (source: Exclude<SettingSource, 'none'>) => t(SOURCE_KEYS[source]);
}

export function InUseLine({ id, text }: { id: string; text: string }) {
  return <p data-testid={id} className="mt-1 text-xs text-muted-foreground">{text}</p>;
}

/** The "In use" line of a field that has a value and a source. */
export function InUseSetting({ id, now }: { id: string; now: SettingNow }) {
  const t = useT();
  const sourceName = useSourceName();
  if (!now) return null;
  const text = now.value === null || now.source === 'none' ? t('settingsInUseNone') : t('settingsInUse', { value: now.value, source: sourceName(now.source) });
  return <InUseLine id={id} text={text} />;
}

/** The environment's value, when it is what is in use, else `fallback`. */
export function envPlaceholder(now: SettingNow, fallback: string): string {
  return now?.source === 'env' && now.value ? now.value : fallback;
}
