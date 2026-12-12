// Reads at most maxBytes of a response body. `over` is true when the body is longer than the cap;
// the text is then the first maxBytes (decoded), or empty when a declared content-length refused it up front.
// A fake without a stream falls back to text() and returns the whole text, flagging `over` only;
// the http-error tests feed such fakes 200 KB bodies and expect them uncut.
export async function readCapped(
  res: Response,
  maxBytes: number,
  opts: { refuseOnLength?: boolean } = {},
): Promise<{ text: string; over: boolean }> {
  const refuse = opts.refuseOnLength ?? true;
  const declared = Number(res.headers?.get?.('content-length'));
  if (refuse && Number.isFinite(declared) && declared > maxBytes) {
    try {
      await res.body?.cancel();
    } catch {}
    return { text: '', over: true };
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const t = typeof res.text === 'function' ? await res.text() : '';
    const s = typeof t === 'string' ? t : '';
    return { text: s, over: new TextEncoder().encode(s).length > maxBytes };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let over = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.length > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      over = true;
      try {
        await reader.cancel();
      } catch {}
      break;
    }
    chunks.push(value);
    total += value.length;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return { text: new TextDecoder().decode(all), over };
}
