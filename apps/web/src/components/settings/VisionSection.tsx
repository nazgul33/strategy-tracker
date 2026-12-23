import { useState } from 'react';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import type { VisionTestInput } from '../../api.types';
import { useT } from '../../i18n';
import { VisionTest } from '../VisionTest';
import { Button, Field, Input, SectionTitle } from '../ui';
import { InUseLine, InUseSetting, envPlaceholder, useSourceName } from './InUseLine';
import { SettingsSaveBar } from './SettingsSaveBar';
import type { SettingsForm } from './useSettingsForm';

const timeoutRange = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };

export function VisionSection({ form }: { form: SettingsForm }) {
  const t = useT();
  const sourceName = useSourceName();
  const [askRemoveKey, setAskRemoveKey] = useState(false);
  const { values } = form;
  const inEffect = form.data?.inEffect;
  const keySource = inEffect?.visionApiKey.source;
  const anyBusy = form.busy !== null;
  // the unsaved vision values, as a save would send them: the test uses them over the saved ones
  const changes = form.changes('vision');
  const typedVision: VisionTestInput = {
    ...(changes.visionBaseUrl !== undefined ? { visionBaseUrl: changes.visionBaseUrl } : {}),
    ...(changes.visionModel !== undefined ? { visionModel: changes.visionModel } : {}),
    ...(typeof changes.visionApiKey === 'string' ? { visionApiKey: changes.visionApiKey } : {}),
  };

  async function onRemoveKey() {
    await form.removeKey();
    setAskRemoveKey(false);
  }

  return (
    <section>
      <SectionTitle>{t('settings.menu.vision')}</SectionTitle>
      <form
        noValidate
        className="max-w-lg space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void form.save('vision');
        }}
      >
        <Field label={t('settingsVisionBaseUrl')}>
          <Input className="w-full" data-testid="visionBaseUrl" value={values.visionBaseUrl} onChange={(e) => form.set('visionBaseUrl', e.target.value)} placeholder={envPlaceholder(inEffect?.visionBaseUrl, 'http://host:8000')} />
          <InUseSetting id="inUse-visionBaseUrl" now={inEffect?.visionBaseUrl} />
        </Field>
        <Field label={t('settingsVisionModel')}>
          <Input className="w-full" data-testid="visionModel" value={values.visionModel} onChange={(e) => form.set('visionModel', e.target.value)} placeholder={envPlaceholder(inEffect?.visionModel, 'Qwen3.8-Flash-Next UD-Q3_K_XL(rtx4090)')} />
          <InUseSetting id="inUse-visionModel" now={inEffect?.visionModel} />
        </Field>
        <Field label={t('settingsVisionApiKey')}>
          <Input className="w-full" type="password" data-testid="visionApiKey" value={values.visionApiKey} onChange={(e) => form.set('visionApiKey', e.target.value)} placeholder={form.data?.hasVisionApiKey ? t('settingsVisionApiKeySet') : ''} autoComplete="off" />
          {keySource && <InUseLine id="inUse-visionApiKey" text={keySource === 'none' ? t('settingsInUseNone') : t('settingsInUseKey', { source: sourceName(keySource) })} />}
          {keySource === 'settings' && (
            <div className="mt-2 flex items-center gap-2">
              {askRemoveKey ? (
                <>
                  <span className="text-sm">{t('settingsRemoveKeyAsk')}</span>
                  <Button type="button" variant="danger" data-testid="confirmRemoveVisionApiKey" busy={form.busy === 'vision'} disabled={anyBusy} onClick={onRemoveKey}>{t('settingsRemoveKeyConfirm')}</Button>
                  <Button type="button" data-testid="cancelRemoveVisionApiKey" disabled={anyBusy} onClick={() => setAskRemoveKey(false)}>{t('cancel')}</Button>
                </>
              ) : (
                <Button type="button" variant="danger" data-testid="removeVisionApiKey" disabled={anyBusy || form.dirty('vision')} onClick={() => setAskRemoveKey(true)}>{t('settingsRemoveKey')}</Button>
              )}
            </div>
          )}
        </Field>
        <VisionTest input={typedVision} modelName={values.visionModel.trim() || inEffect?.visionModel.value || ''} disabled={anyBusy} />
        <Field label={t('settingsVisionTimeout')} hint={t('settingsVisionTimeoutHint', timeoutRange)}>
          <Input
            type="number"
            data-testid="visionTimeoutSec"
            min={MIN_VISION_TIMEOUT_SEC}
            max={MAX_VISION_TIMEOUT_SEC}
            step={1}
            value={values.visionTimeoutSec}
            onChange={(e) => form.set('visionTimeoutSec', e.target.value)}
          />
        </Field>
        <SettingsSaveBar form={form} group="vision" />
      </form>
    </section>
  );
}
