import type { SettingsGroup } from '../../settingsdraft';
import { useT } from '../../i18n';
import { Button, ErrorNote } from '../ui';
import type { SettingsForm } from './useSettingsForm';

/** The end of a group's form: its notice or error, "Unsaved changes", Discard and Save. */
export function SettingsSaveBar({ form, group }: { form: SettingsForm; group: SettingsGroup }) {
  const t = useT();
  const dirty = form.dirty(group);
  const { notice, error } = form.status(group);
  const off = !dirty || form.busy !== null;
  // a value typed while a save ran leaves the group unsaved: "saved" would stand beside "unsaved"
  const saved = notice && !dirty ? notice : null;
  return (
    <div>
      {/* mounted at all times, so a screen reader announces the notice when it appears; empty, it takes no room */}
      <div role="status" data-testid={`settings-status-${group}`} className={saved ? 'mb-4' : undefined}>
        {saved && <div className="rounded-lg border border-good/30 bg-good/10 px-4 py-2 text-sm text-good">{saved}</div>}
      </div>
      <div className="space-y-4">
        {error && <ErrorNote message={error} />}
        <div className="flex items-center gap-2">
          {dirty && <span data-testid={`settings-dirty-${group}`} className="text-xs text-warning">{t('settings.unsaved')}</span>}
          <Button type="button" data-testid={`settings-discard-${group}`} disabled={off} onClick={() => form.discard(group)}>{t('settings.discard')}</Button>
          <Button type="submit" variant="primary" data-testid={`settings-save-${group}`} disabled={off} busy={form.busy === group}>{t('settingsSave')}</Button>
        </div>
      </div>
    </div>
  );
}
