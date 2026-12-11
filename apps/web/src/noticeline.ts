// The labels of the Telegram catalog's `capture-vision-original-error` line (packages/telegram/src/i18n.ts);
// noticeline.test.ts pins them against it. The web does not import @st/telegram.
export const ORIGINAL_ERROR_LABELS = ['Original error: ', '원본 오류: '] as const;

export const firstLine = (text: string): string => text.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';

const originalErrorLine = (text: string): string | null => {
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const label = ORIGINAL_ERROR_LABELS.find((l) => line.startsWith(l));
    if (label !== undefined && line.slice(label.length).trim() !== '') return line;
  }
  return null;
};

// The collapsed line of a notice: a notice with no run shows the service's own error line when it
// has one, as stored and untranslated; every other notice shows its first non-blank line.
export const noticeLine = (runId: number | null, text: string): string =>
  (runId === null ? originalErrorLine(text) : null) ?? firstLine(text);
