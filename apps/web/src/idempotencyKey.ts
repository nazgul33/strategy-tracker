// A fresh `Idempotency-Key` (1 to 64 of `[A-Za-z0-9-]`). `crypto.randomUUID` exists only in a secure context (HTTPS or localhost), so over
// plain HTTP on a LAN address the key is 32 hex characters from `crypto.getRandomValues`.
export function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
