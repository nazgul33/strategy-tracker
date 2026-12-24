import { useId } from 'react';
import { api } from '../../api';
import type { VisionTestInput } from '../../api.types';
import { useT } from '../../i18n';
import { Button, ErrorNote, Input } from '../ui';
import { InUseSetting, envPlaceholder } from './InUseLine';
import type { SettingsForm } from './useSettingsForm';
import { useTypedRequest } from './useTypedRequest';

const FAILURE_KEYS = {
  http: 'upload.badExtractHttp',
  incompatible: 'upload.badExtractIncompatible',
  timeout: 'settingsTestTimeout',
  'no-list': 'settings.models.noList',
  'not-configured': 'settings.models.noUrl',
} as const;

/** The model name field and "Find models": the server's own list, asked for with the URL and key typed on the page. A pick is an unsaved change. */
export function ModelField({ form, input }: { form: SettingsForm; input: Pick<VisionTestInput, 'visionBaseUrl' | 'visionApiKey'> }) {
  const t = useT();
  const id = useId();
  const model = form.values.visionModel;
  const now = form.data?.inEffect?.visionModel;

  const { busy, result, failure, run, reset } = useTypedRequest([input, form.data?.inEffect?.visionApiKey.source], () => api.listVisionModels(input));

  function pick(name: string) {
    form.set('visionModel', name);
    reset();
    document.getElementById(id)?.focus();
  }

  let note: React.ReactNode = null;
  if (result !== null && !result.ok) {
    const lines = [t(FAILURE_KEYS[result.reason])];
    if (result.reason !== 'timeout' && result.reason !== 'not-configured') lines.push(t('upload.visionOriginalError', { detail: result.detail }));
    note = <ErrorNote message={lines.join('\n')} />;
  } else if (failure !== null) {
    note = <ErrorNote message={failure} />;
  }

  const empty = result?.ok === true && result.models.length === 0;

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">{t('settingsVisionModel')}</label>
      <div className="flex gap-2">
        <Input id={id} className="min-w-0 flex-1" data-testid="visionModel" value={model} onChange={(e) => form.set('visionModel', e.target.value)} placeholder={envPlaceholder(now, 'Qwen3.8-Flash-Next UD-Q3_K_XL(rtx4090)')} />
        <Button type="button" className="min-w-28 shrink-0" data-testid="findModels" busy={busy} disabled={form.busy !== null} onClick={run}>{t('settings.models.find')}</Button>
      </div>
      <InUseSetting id="inUse-visionModel" now={now} />
      {result?.ok === true && result.models.length > 0 && (
        <ul data-testid="modelList" aria-label={t('settings.models.list')} className="mt-2 max-h-60 overflow-y-auto rounded border border-border">
          {result.models.map((name) => {
            const current = name === model.trim();
            return (
              <li key={name}>
                <button type="button" aria-current={current || undefined} onClick={() => pick(name)} className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-sm hover:bg-muted">
                  <span className="min-w-0 break-all">{name}</span>
                  {current && <span aria-hidden="true">✓</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {/* mounted at all times, so a screen reader announces the text when it appears */}
      <div role="status">
        {empty && <p data-testid="modelsResult" className="mt-2 text-sm text-muted-foreground">{t('settings.models.empty')}</p>}
      </div>
      {note && <div data-testid="modelsResult" className="mt-2 text-sm">{note}</div>}
    </div>
  );
}
