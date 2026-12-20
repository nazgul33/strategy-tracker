/** The screenshot image types the server takes in and the web upload offers (exact, lower case). */
export const CAPTURE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

export function isCaptureMime(mime: string): boolean {
  return (CAPTURE_MIMES as readonly string[]).includes(mime);
}

/** The largest screenshot in bytes (8 MiB): the web upload and its route, a stored image, a Telegram photo download. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** The `bad-extract` detail of a read that ran past the vision time limit: the server records it as `timeout`, the web and Telegram word it. */
export const VISION_TIMEOUT_DETAIL = 'vision timed out';
