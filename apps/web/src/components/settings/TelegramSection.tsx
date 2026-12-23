import { useT } from '../../i18n';
import { Field, SectionTitle, Select } from '../ui';
import { InUseLine, useSourceName } from './InUseLine';
import { SettingsSaveBar } from './SettingsSaveBar';
import type { SettingsForm } from './useSettingsForm';

export function TelegramSection({ form }: { form: SettingsForm }) {
  const t = useT();
  const sourceName = useSourceName();
  const inEffect = form.data?.inEffect;
  return (
    <section>
      <SectionTitle>{t('settings.menu.telegram')}</SectionTitle>
      <form
        noValidate
        className="max-w-lg space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void form.save('telegram');
        }}
      >
        <Field label={t('settingsDigestLang')}>
          <Select data-testid="digestLang" value={form.values.digestLang} onChange={(e) => form.set('digestLang', e.target.value)}>
            <option value="">{t('settingsNoOverride')}</option>
            <option value="en">{t('langEn')}</option>
            <option value="ko">{t('langKo')}</option>
          </Select>
          {inEffect && (
            <InUseLine
              id="inUse-digestLang"
              text={t('settingsInUse', { value: t(inEffect.digestLang.value === 'ko' ? 'langKo' : 'langEn'), source: sourceName(inEffect.digestLang.source) })}
            />
          )}
        </Field>
        <p className="text-xs text-muted-foreground">{t('settings.applies.telegram')}</p>
        <SettingsSaveBar form={form} group="telegram" />
      </form>
    </section>
  );
}
