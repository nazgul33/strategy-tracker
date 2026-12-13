import type { PrivateBox } from '@st/ingest';

import { maskBands } from '../domain/mask-bands';

export type Img = { base64: string; mime: string };

export const NO_PRIVACY_ANSWER = 'no privacy answer';
export const UNDECODABLE = 'image could not be decoded';

/**
 * `masked`: a band was applied. `ok: false`: nothing may be kept; `detail` says why (the detail a call's record carries) and
 * `notConfigured` that the vision setup was cleared before the call could be made.
 */
export type MaskedImage = { ok: true; image: Img; masked: boolean } | { ok: false; detail: string; notConfigured?: true };

/** Applies the read's private boxes to a screenshot; with none, the image comes back as it is (and is not decoded). */
export async function maskImage(image: Img, boxes: readonly PrivateBox[]): Promise<MaskedImage> {
  const out = await maskBands({ bytes: Buffer.from(image.base64, 'base64'), mime: image.mime }, [...boxes]);
  if ('error' in out) return { ok: false, detail: UNDECODABLE };
  if (!out.masked) return { ok: true, image, masked: false };
  return { ok: true, image: { base64: Buffer.from(out.bytes).toString('base64'), mime: out.mime }, masked: true };
}

/**
 * What may be kept of a screenshot the read has answered for. With masking on, the read's boxes are applied: to the image that came
 * in, and again to one that arrived masked (`arrivedMasked`: a Telegram photo; the value says whether a band was applied then), where
 * a missed band the read finds is still hidden. A read with no privacy answer (`null` or absent) is a failed check unless the image
 * arrived masked, and so is an image that cannot be decoded when there are boxes to apply. With masking off the image is kept as it
 * came (and an arrived note is kept).
 */
export async function checkedImage(image: Img, boxes: readonly PrivateBox[] | null | undefined, opts: { on: boolean; arrivedMasked?: boolean }): Promise<MaskedImage> {
  const arrived = opts.arrivedMasked;
  if (!opts.on) return { ok: true, image, masked: arrived === true };
  if (!boxes) return arrived === undefined ? { ok: false, detail: NO_PRIVACY_ANSWER } : { ok: true, image, masked: arrived };
  const out = await maskImage(image, boxes);
  return out.ok && arrived === true ? { ...out, masked: true } : out;
}
