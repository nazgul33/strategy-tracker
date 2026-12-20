import { isCaptureMime, MAX_IMAGE_BYTES } from '@st/core';

export function pickRefusal(file: { type: string; size: number }): 'unsupported-image' | 'image-too-large' | null {
  if (!isCaptureMime(file.type)) return 'unsupported-image';
  if (file.size > MAX_IMAGE_BYTES) return 'image-too-large';
  return null;
}

// KB while the rounded figure is below 1000, so a file just under 1 MiB reads "1.0 MB", never "1024 KB".
export function fileSizeText(bytes: number): string {
  const kb = Math.round(bytes / 1024);
  if (kb < 1000) return `${Math.max(1, kb)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/** The same file picked again has the same id, so a refused one is listed once. */
export function refusalId(file: { name: string; size: number; lastModified: number }): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}
