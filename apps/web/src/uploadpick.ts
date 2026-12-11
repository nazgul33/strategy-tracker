// Mirrors the server's checks (apps/server/src/domain/capture-image.ts) so a bad pick is refused before upload.
export const UPLOAD_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export function pickRefusal(file: { type: string; size: number }): 'unsupported-image' | 'image-too-large' | null {
  if (!(UPLOAD_MIMES as readonly string[]).includes(file.type)) return 'unsupported-image';
  if (file.size > MAX_UPLOAD_BYTES) return 'image-too-large';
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
