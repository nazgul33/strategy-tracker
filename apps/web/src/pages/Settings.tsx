import { useEffect, useState, type FormEvent } from 'react';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { ApiError, api } from '../api';
import type { SettingSource, SettingsDto, VisionTestInput } from '../api.types';
import { splitCalendarApi } from '../api.splitcalendar';
import { AccountsSection } from '../components/broker/AccountsSection';
import { useAsync, useRefreshOnFocus } from '../components/hooks';
import { VisionTest } from '../components/VisionTest';
import { PriceBarsStatus } from '../components/PriceBarsStatus';
import { SplitCalendarRefusal } from '../components/SplitCalendarRefusal';
import { SplitCalendarTable } from '../components/SplitCalendarTable';
import { SplitDecisionNote } from '../components/SplitDecisionNote';
import { SplitDecisions } from '../components/SplitDecisions';
import { useSplitDecision } from '../components/useSplitDecision';
import { Button, ErrorNote, Field, Input, SectionTitle, Select, Spinner, Textarea } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';

// `none` has no name here: a field with nothing behind it reads settingsInUseNone
const SOURCE_KEYS = { settings: 'upload.visionSourceSettings', env: 'upload.visionSourceEnv' } as const;

const timeoutRange = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };

function InUseLine({ id, text }: { id: string; text: string }) {
  return <p data-testid={id} className="mt-1 text-xs text-muted">{text}</p>;
}

export function SettingsPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getSettings(), []);

  const [visionBaseUrl, setVisionBaseUrl] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [visionApiKey, setVisionApiKey] = useState('');
  const [visionTimeoutSec, setVisionTimeoutSec] = useState('');
  const [digestLang, setDigestLang] = useState('en');
  const [barTickers, setBarTickers] = useState('');
  // One counter for what the candle job and the split calendar show: a decision, a restart or a save reads both again.
  const [refresh, setRefresh] = useState(0);
  const board = useAsync(() => splitCalendarApi.board(), [refresh]);
  const onDecided = () => setRefresh((n) => n + 1);
  // a page left open while the candle job or the calendar read ran shows it when the window is looked at again
  useRefreshOnFocus(() => setRefresh((n) => n + 1));
  // one request at a time for both lists, and one place for what it said
  const decision = useSplitDecision(onDecided);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [askRemoveKey, setAskRemoveKey] = useState(false);

  useEffect(() => {
    if (!data) return;
    setVisionBaseUrl(data.visionBaseUrl);
    setVisionModel(data.visionModel);
    setVisionTimeoutSec(String(data.visionTimeoutSec));
    setDigestLang(data.digestLang);
    setBarTickers(data.barTickers.join(', '));
  }, [data]);

  const changesOf = (d: SettingsDto) => ({
    ...(visionBaseUrl !== d.visionBaseUrl ? { visionBaseUrl } : {}),
    ...(visionModel !== d.visionModel ? { visionModel } : {}),
    ...(visionTimeoutSec !== String(d.visionTimeoutSec) ? { visionTimeoutSec: Number(visionTimeoutSec) } : {}),
    ...(digestLang !== d.digestLang ? { digestLang } : {}),
    ...(barTickers !== d.barTickers.join(', ') ? { barTickers } : {}),
    ...(visionApiKey ? { visionApiKey } : {}),
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setNotice(null);
    setSaveError(null);
    try {
      const changes = changesOf(data);
      if (Object.keys(changes).length > 0) {
        await api.saveSettings(changes);
        setVisionApiKey('');
        await reload();
        setRefresh((n) => n + 1);
      }
      setNotice(t('settingsSaved'));
    } catch (err) {
      const code: string | null = err instanceof ApiError ? err.code : null;
      setSaveError(
        code === 'invalid barTickers' ? t('settings.barTickersInvalid')
          : code === 'invalid visionTimeoutSec' ? t('settingsErr.invalid visionTimeoutSec', timeoutRange)
            : errorText(err, t, 'settingsErr'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function onRemoveKey() {
    setBusy(true);
    setNotice(null);
    setSaveError(null);
    try {
      await api.saveSettings({ visionApiKey: null });
      await reload();
      setNotice(t('settingsKeyRemoved'));
    } catch (err) {
      setSaveError(errorText(err, t, 'settingsErr'));
    } finally {
      setAskRemoveKey(false);
      setBusy(false);
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorNote message={error} />;

  const inEffect = data?.inEffect;
  const sourceText = (source: Exclude<SettingSource, 'none'>) => t(SOURCE_KEYS[source]);
  const inUse = (id: string, now: { value: string | null; source: SettingSource } | undefined) =>
    now && <InUseLine id={id} text={now.value === null || now.source === 'none' ? t('settingsInUseNone') : t('settingsInUse', { value: now.value, source: sourceText(now.source) })} />;
  const envPlaceholder = (now: { value: string | null; source: SettingSource } | undefined, fallback: string) =>
    now?.source === 'env' && now.value ? now.value : fallback;
  const keySource = inEffect?.visionApiKey.source;
  // the unsaved vision values, as a save would send them: the test uses them over the saved ones
  const { visionBaseUrl: typedUrl, visionModel: typedModel, visionApiKey: typedKey }: VisionTestInput = data === undefined ? {} : changesOf(data);
  const typedVision: VisionTestInput = { ...(typedUrl !== undefined ? { visionBaseUrl: typedUrl } : {}), ...(typedModel !== undefined ? { visionModel: typedModel } : {}), ...(typedKey !== undefined ? { visionApiKey: typedKey } : {}) };
  const unsaved = data !== undefined && Object.keys(changesOf(data)).length > 0;

  return (
    <div>
      <SectionTitle>{t('settingsTitle')}</SectionTitle>
      <form onSubmit={onSubmit} noValidate className="max-w-lg space-y-4">
        <Field label={t('settingsVisionBaseUrl')}>
          <Input data-testid="visionBaseUrl" value={visionBaseUrl} onChange={(e) => setVisionBaseUrl(e.target.value)} placeholder={envPlaceholder(inEffect?.visionBaseUrl, 'http://host:8000')} />
          {inUse('inUse-visionBaseUrl', inEffect?.visionBaseUrl)}
        </Field>
        <Field label={t('settingsVisionModel')}>
          <Input data-testid="visionModel" value={visionModel} onChange={(e) => setVisionModel(e.target.value)} placeholder={envPlaceholder(inEffect?.visionModel, 'Qwen3.8-Flash-Next UD-Q3_K_XL(rtx4090)')} />
          {inUse('inUse-visionModel', inEffect?.visionModel)}
        </Field>
        <Field label={t('settingsVisionApiKey')}>
          <Input type="password" data-testid="visionApiKey" value={visionApiKey} onChange={(e) => setVisionApiKey(e.target.value)} placeholder={data?.hasVisionApiKey ? t('settingsVisionApiKeySet') : ''} autoComplete="off" />
          {keySource && <InUseLine id="inUse-visionApiKey" text={keySource === 'none' ? t('settingsInUseNone') : t('settingsInUseKey', { source: sourceText(keySource) })} />}
          {keySource === 'settings' && (
            <div className="mt-2 flex items-center gap-2">
              {askRemoveKey ? (
                <>
                  <span className="text-sm">{t('settingsRemoveKeyAsk')}</span>
                  <Button type="button" variant="danger" data-testid="confirmRemoveVisionApiKey" busy={busy} onClick={onRemoveKey}>{t('settingsRemoveKeyConfirm')}</Button>
                  <Button type="button" data-testid="cancelRemoveVisionApiKey" disabled={busy} onClick={() => setAskRemoveKey(false)}>{t('cancel')}</Button>
                </>
              ) : (
                <Button type="button" variant="danger" data-testid="removeVisionApiKey" disabled={busy || unsaved} onClick={() => setAskRemoveKey(true)}>{t('settingsRemoveKey')}</Button>
              )}
            </div>
          )}
        </Field>
        <VisionTest input={typedVision} modelName={visionModel.trim() || inEffect?.visionModel.value || ''} disabled={busy} />
        <Field label={t('settingsVisionTimeout')} hint={t('settingsVisionTimeoutHint', timeoutRange)}>
          <Input
            type="number"
            data-testid="visionTimeoutSec"
            min={MIN_VISION_TIMEOUT_SEC}
            max={MAX_VISION_TIMEOUT_SEC}
            step={1}
            value={visionTimeoutSec}
            onChange={(e) => setVisionTimeoutSec(e.target.value)}
          />
        </Field>
        <Field label={t('settingsDigestLang')}>
          <Select data-testid="digestLang" value={digestLang} onChange={(e) => setDigestLang(e.target.value)}>
            <option value="">{t('settingsNoOverride')}</option>
            <option value="en">{t('langEn')}</option>
            <option value="ko">{t('langKo')}</option>
          </Select>
          {inEffect && (
            <InUseLine
              id="inUse-digestLang"
              text={t('settingsInUse', { value: t(inEffect.digestLang.value === 'ko' ? 'langKo' : 'langEn'), source: sourceText(inEffect.digestLang.source) })}
            />
          )}
        </Field>
        <p className="text-xs text-muted">{t('settingsApplies')}</p>
        <Field label={t('settings.barTickers')} hint={t('settings.barTickersHint')}>
          <Textarea data-testid="barTickers" rows={2} value={barTickers} onChange={(e) => setBarTickers(e.target.value)} placeholder="TQQQ, SOXL" autoComplete="off" />
        </Field>
        {notice && (
          <div className="rounded-lg border border-good/30 bg-good/10 px-4 py-2 text-sm text-good">{notice}</div>
        )}
        {saveError && <ErrorNote message={saveError} />}
        <Button type="submit" variant="primary" busy={busy}>{t('settingsSave')}</Button>
      </form>
      <div className="mt-6">
        {board.error !== undefined && <ErrorNote message={board.error} />}
        {/* A board whose last read failed is not shown: its buttons would act on a list that may be out of date. */}
        {board.error === undefined && board.data !== undefined && (
          <>
            <SplitDecisionNote decided={decision.decided} error={decision.error} />
            {board.data.refusal != null && <SplitCalendarRefusal key={board.data.refusal.token} refusal={board.data.refusal} onChanged={onDecided} />}
            <SplitDecisions decisions={board.data.decisions} busy={decision.busy} decide={decision.decide} onChanged={onDecided} />
            <SplitCalendarTable board={board.data} busy={decision.busy} decide={decision.decide} />
          </>
        )}
        <PriceBarsStatus refresh={refresh} />
      </div>
      <div className="mt-6">
        <AccountsSection />
      </div>
    </div>
  );
}
