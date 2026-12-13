import { api } from '../api';
import { useT } from '../i18n';

// A stored screenshot that opens the original in a new tab, so small digits
// can be read at full size. Shared by the Compare dialog and the Vision review tab.
export function ScreenshotLink({ captureId, imgClassName = '', version }: { captureId: number; imgClassName?: string; version?: number }) {
  const t = useT();
  // The image route is cached for five minutes: a picture that was replaced (masked by hand) is asked for again under a new `v`.
  const src = version === undefined ? api.captureImageUrl(captureId) : `${api.captureImageUrl(captureId)}?v=${version}`;
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      title={t('screenshotOpenFull')}
      className="block"
    >
      <img
        src={src}
        alt={t('pendingScreenshotAlt')}
        loading="lazy"
        className={imgClassName}
      />
    </a>
  );
}
