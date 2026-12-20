export type SealPurpose = 'broker-secrets' | 'broker-token';

export interface SecretBox {
  seal(plain: string, purpose: SealPurpose): Promise<string>;
  open(sealed: string, purpose: SealPurpose): Promise<string>;
}

const PREFIX = 'v1:';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/;

/** 32 bytes in standard padded base64, or null. No other form is accepted. */
export function parseBrokerKey(text: string): Uint8Array | null {
  if (!KEY_RE.test(text)) return null;
  const bytes = new Uint8Array(Buffer.from(text, 'base64'));
  return bytes.length === KEY_BYTES ? bytes : null;
}

function unreadable(): Error {
  return new Error('sealed value unreadable');
}

/**
 * AES-256-GCM over `crypto.subtle`. Each seal draws a fresh 12-byte nonce; the purpose is bound as
 * additional data, so a value sealed for one purpose does not open for another.
 * Output: `v1:` + base64(nonce, then the ciphertext with its tag).
 */
export function makeSecretBox(key: Uint8Array): SecretBox {
  const raw = new Uint8Array(key);
  let imported: Promise<CryptoKey> | null = null;
  const cryptoKey = (): Promise<CryptoKey> => {
    imported ??= crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return imported;
  };
  const aad = (purpose: SealPurpose): Uint8Array<ArrayBuffer> => new Uint8Array(new TextEncoder().encode(purpose));

  return {
    async seal(plain, purpose) {
      const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
      const body = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: nonce, additionalData: aad(purpose) },
          await cryptoKey(),
          new TextEncoder().encode(plain),
        ),
      );
      const out = new Uint8Array(NONCE_BYTES + body.length);
      out.set(nonce, 0);
      out.set(body, NONCE_BYTES);
      return PREFIX + Buffer.from(out).toString('base64');
    },

    async open(sealed, purpose) {
      if (!sealed.startsWith(PREFIX)) throw unreadable();
      try {
        const bytes = new Uint8Array(Buffer.from(sealed.slice(PREFIX.length), 'base64'));
        if (bytes.length < NONCE_BYTES + TAG_BYTES) throw unreadable();
        const plain = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: bytes.slice(0, NONCE_BYTES), additionalData: aad(purpose) },
          await cryptoKey(),
          bytes.slice(NONCE_BYTES),
        );
        return new TextDecoder('utf-8', { fatal: true }).decode(plain);
      } catch {
        throw unreadable();
      }
    },
  };
}
