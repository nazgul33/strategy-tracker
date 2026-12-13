import { maskTop } from '../domain/mask-top';

export type Img = { base64: string; mime: string };

export const NO_PRIVACY_ANSWER = 'no privacy answer';
export const UNDECODABLE = 'image could not be decoded';

/**
 * `masked`: the top band was applied. `ok: false`: nothing may be kept; `detail` says why (the detail a call's record carries) and
 * `notConfigured` that the vision setup was cleared before the call could be made.
 */
export type MaskedImage = { ok: true; image: Img; masked: boolean } | { ok: false; detail: string; notConfigured?: true };

/** Blacks out the top of a screenshot when the read says an account is shown; when it is not, the image comes back as it is (and is not decoded). */
export async function maskImage(image: Img, shown: boolean): Promise<MaskedImage> {
  const out = await maskTop({ bytes: Buffer.from(image.base64, 'base64'), mime: image.mime }, shown);
  if ('error' in out) return { ok: false, detail: UNDECODABLE };
  if (!out.masked) return { ok: true, image, masked: false };
  return { ok: true, image: { base64: Buffer.from(out.bytes).toString('base64'), mime: out.mime }, masked: true };
}

/**
 * What may be kept of a screenshot the read has answered for. With masking on and the read saying an account is shown, the top band is
 * applied: to the image that came in, and again to one that arrived masked (`arrivedMasked`: a Telegram photo; the value says whether
 * the band was applied then; the band is the same rows, so the second pass changes nothing). A read with no privacy answer
 * (`null` or absent) is a failed check unless the image arrived masked, and so is an image that cannot be decoded when the band is
 * to be applied. With masking off the image is kept as it came (and an arrived note is kept).
 */
export async function checkedImage(image: Img, accountShown: boolean | null | undefined, opts: { on: boolean; arrivedMasked?: boolean }): Promise<MaskedImage> {
  const arrived = opts.arrivedMasked;
  if (!opts.on) return { ok: true, image, masked: arrived === true };
  if (accountShown === null || accountShown === undefined) return arrived === undefined ? { ok: false, detail: NO_PRIVACY_ANSWER } : { ok: true, image, masked: arrived };
  const out = await maskImage(image, accountShown);
  return out.ok && arrived === true ? { ...out, masked: true } : out;
}
