import { useEffect, useState, type FormEvent } from 'react';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { ApiError, api } from '../api';
import { splitCalendarApi } from '../api.splitcalendar';
import { useAsync, useRefreshOnFocus } from '../components/hooks';
import { PriceBarsStatus } from '../components/PriceBarsStatus';
import { SplitCalendarRefusal } from '../components/SplitCalendarRefusal';
import { SplitCalendarTable } from '../components/SplitCalendarTable';
import { SplitDecisionNote } from '../components/SplitDecisionNote';
import { SplitDecisions } from '../components/SplitDecisions';
import { useSplitDecision } from '../components/useSplitDecision';
import { Button, ErrorNote, Field, Input, SectionTitle, Select, Spinner, Textarea } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';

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

  useEffect(() => {
    if (!data) return;
    setVisionBaseUrl(data.visionBaseUrl);
    setVisionModel(data.visionModel);
    setVisionTimeoutSec(String(data.visionTimeoutSec));
    setDigestLang(data.digestLang);
    setBarTickers(data.barTickers.join(', '));
  }, [data]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setNotice(null);
    setSaveError(null);
    try {
      const changes = {
        ...(visionBaseUrl !== data.visionBaseUrl ? { visionBaseUrl } : {}),
        ...(visionModel !== data.visionModel ? { visionModel } : {}),
        ...(visionTimeoutSec !== String(data.visionTimeoutSec)
          ? { visionTimeoutSec: Number(visionTimeoutSec) }
          : {}),
        ...(digestLang !== data.digestLang ? { digestLang } : {}),
        ...(barTickers !== data.barTickers.join(', ') ? { barTickers } : {}),
        ...(visionApiKey ? { visionApiKey } : {}),
      };
      if (Object.keys(changes).length > 0) {
        await api.saveSettings(changes);
        setVisionApiKey('');
        reload();
        setRefresh((n) => n + 1);
      }
      setNotice(t('settingsSaved'));
    } catch (err) {
      setSaveError(err instanceof ApiError && err.code === 'invalid barTickers' ? t('settings.barTickersInvalid') : errorText(err, t, 'settingsErr'));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorNote message={error} />;

  return (
    <div>
      <SectionTitle>{t('settingsTitle')}</SectionTitle>
      <form onSubmit={onSubmit} noValidate className="max-w-lg space-y-4">
        <Field label={t('settingsVisionBaseUrl')}>
          <Input data-testid="visionBaseUrl" value={visionBaseUrl} onChange={(e) => setVisionBaseUrl(e.target.value)} placeholder="http://host:8000" />
        </Field>
        <Field label={t('settingsVisionModel')}>
          <Input data-testid="visionModel" value={visionModel} onChange={(e) => setVisionModel(e.target.value)} placeholder="Qwen3.8-Flash-Next UD-Q3_K_XL(rtx4090)" />
        </Field>
        <Field label={t('settingsVisionApiKey')}>
          <Input type="password" data-testid="visionApiKey" value={visionApiKey} onChange={(e) => setVisionApiKey(e.target.value)} placeholder={data?.hasVisionApiKey ? t('settingsVisionApiKeySet') : ''} autoComplete="off" />
        </Field>
        <Field label={t('settingsVisionTimeout')} hint={t('settingsVisionTimeoutHint')}>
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
            <option value="en">{t('langEn')}</option>
            <option value="ko">{t('langKo')}</option>
          </Select>
        </Field>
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
        {board.data !== undefined && (
          <>
            <SplitDecisionNote decided={decision.decided} error={decision.error} />
            {board.data.refusal != null && <SplitCalendarRefusal refusal={board.data.refusal} onChanged={onDecided} />}
            <SplitDecisions decisions={board.data.decisions} busy={decision.busy} decide={decision.decide} onChanged={onDecided} />
            <SplitCalendarTable board={board.data} busy={decision.busy} decide={decision.decide} />
          </>
        )}
        <PriceBarsStatus refresh={refresh} />
      </div>
    </div>
  );
}
