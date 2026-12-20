# Platforms: Accounts and secrets
Scope: the `BROKER_SECRET_KEY` environment variable, the box that seals and opens stored broker credentials and tokens, and what a key that is lost or changed does.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md) (the secret masking in messages).
Main code: `apps/server/src/wire/broker/secret-box.ts`, `apps/server/src/wire/deps.ts`

## The key
`BROKER_SECRET_KEY` is 32 random bytes in standard base64 with padding (`openssl rand -base64 32`), which is exactly 43 base64 characters and one `=`. `parseBrokerKey` accepts only that form and returns the 32 bytes; URL-safe characters, missing padding and any other length give null. `parseEnv` reads it into `EnvConfig.brokerSecretKey`: unset or blank gives null (broker accounts cannot be stored), and a value that `parseBrokerKey` refuses adds `BROKER_SECRET_KEY` to the `invalid environment:` list, so the server does not start; the value itself is never in the message.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`parseBrokerKey`), `apps/server/src/wire/deps.ts` (`parseEnv`, `EnvConfig`)
- Tests: `apps/server/test/broker-secret-box.test.ts`, `apps/server/test/broker-env.test.ts`

## The secret box
`makeSecretBox` takes the key and gives `seal` and `open` over AES-256-GCM through `crypto.subtle`; it imports the `CryptoKey` once, on first use. Each `seal` draws a fresh 12-byte nonce from `crypto.getRandomValues`, so sealing one text twice gives two different outputs. The purpose (`broker-secrets` for an account's credentials, `broker-token` for its stored token) is the additional authenticated data, so a value sealed for one purpose does not open for the other. The output is `v1:` followed by the base64 of the nonce and then the ciphertext with its 16-byte tag.
`open` throws `Error('sealed value unreadable')` for a missing `v1:` prefix, bytes that are too short or not base64, a wrong key, the wrong purpose or any changed byte. The error carries neither the sealed value nor the plain text.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`makeSecretBox`, `SecretBox`, `SealPurpose`)
- Tests: `apps/server/test/broker-secret-box.test.ts`

## A lost or changed key
Nothing re-encrypts stored values: a sealed value opens only with the key that sealed it. After the key is lost or changed, `open` throws for every stored credential and token, and the owner enters the credentials again in Settings. With no key set, accounts cannot be stored at all.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`makeSecretBox`)
- Tests: `apps/server/test/broker-secret-box.test.ts`

## Known limits
- The key is read once at start-up; there is no key rotation and no second key.
