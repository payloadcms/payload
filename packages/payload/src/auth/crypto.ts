import crypto from 'crypto'

/**
 * A single secret in the keyring, with its derived keys precomputed.
 */
export type EncryptionKey = {
  /** One-way fingerprint of `v1Key` (16 hex chars), stored in the v1 envelope. */
  keyId: string
  /** Legacy 32-char key for aes-256-ctr and the apiKey HMAC index. */
  legacyKey: string
  /** The raw `PAYLOAD_SECRET` string. */
  secret: string
  /** True 32-byte key (HKDF) for the aes-256-gcm v1 envelope. */
  v1Key: Buffer
}

/**
 * The set of secrets Payload accepts. `active` is used for all writes; every
 * entry (active + `previousSecrets`) is accepted for reads.
 */
export type EncryptionKeyring = {
  /** Entry used for all new writes (the current `PAYLOAD_SECRET`). */
  active: EncryptionKey
  all: EncryptionKey[]
  /** keyId -> entry, for O(1) v1 key selection. */
  byId: Record<string, EncryptionKey>
}

type CryptoContext = {
  encryptionKeyring: EncryptionKeyring
  secret: string
}

const legacyAlgorithm = 'aes-256-ctr'
const v1Algorithm = 'aes-256-gcm'
const v1Prefix = 'v1'

/**
 * Legacy key derivation (pre-v1 aes-256-ctr values and the apiKey HMAC index).
 * Kept in sync with `BasePayload.secret`.
 */
export const deriveSecretKey = (secret: string): string =>
  crypto.createHash('sha256').update(secret).digest('hex').slice(0, 32)

/**
 * v1 key derivation: a true 32-byte key via HKDF, correcting the reduced
 * effective entropy of the legacy derivation.
 */
export const deriveKeyV1 = (secret: string): Buffer =>
  Buffer.from(crypto.hkdfSync('sha256', secret, '', 'payload-secret-v1', 32))

/** Non-secret fingerprint of a v1 key, used to select the key on decrypt. */
export const keyIdFor = (v1Key: Buffer): string =>
  crypto.createHash('sha256').update(v1Key).digest('hex').slice(0, 16)

const MAX_KEY_CACHE_SIZE = 64
const encryptionKeyCache = new Map<string, EncryptionKey>()

export const buildEncryptionKey = (secret: string): EncryptionKey => {
  const cached = encryptionKeyCache.get(secret)
  if (cached) {
    return cached
  }
  const v1Key = deriveKeyV1(secret)
  const entry: EncryptionKey = {
    keyId: keyIdFor(v1Key),
    legacyKey: deriveSecretKey(secret),
    secret,
    v1Key,
  }
  if (encryptionKeyCache.size >= MAX_KEY_CACHE_SIZE) {
    const oldest = encryptionKeyCache.keys().next().value
    if (oldest !== undefined) {
      encryptionKeyCache.delete(oldest)
    }
  }
  encryptionKeyCache.set(secret, entry)
  return entry
}

const resolveExplicitKey = (
  keyring: EncryptionKeyring | undefined,
  secret: string,
): EncryptionKey => {
  const existing = keyring?.all.find((entry) => entry.secret === secret)
  return existing ?? buildEncryptionKey(secret)
}

/**
 * Builds the keyring from the active secret followed by any previous secrets.
 * The first entry is the active (writing) key.
 */
export const buildEncryptionKeyring = (secrets: string[]): EncryptionKeyring => {
  const all = secrets.map(buildEncryptionKey)
  const byId: Record<string, EncryptionKey> = {}
  for (const key of all) {
    // First writer wins if two secrets somehow share a keyId.
    if (!byId[key.keyId]) {
      byId[key.keyId] = key
    }
  }
  return { active: all[0]!, all, byId }
}

const v1IvBytes = 12
const v1TagBytes = 16
const isHexOfBytes = (value: string, bytes: number): boolean =>
  value.length === bytes * 2 && /^[0-9a-f]+$/i.test(value)

export type EncryptOptions = {
  /** Optional UTF-8 additional authenticated data bound into the AES-256-GCM tag. */
  aad?: string
  secret?: string
}

export type DecryptOptions = {
  /** Optional UTF-8 additional authenticated data that must match the value passed to encrypt(). */
  aad?: string
  /** Set to false to reject unauthenticated pre-v1 AES-256-CTR ciphertexts. Defaults to true. */
  allowLegacyDecrypt?: boolean
  secret?: string
}

/**
 * Encrypts `text` under the active secret using the versioned aes-256-gcm
 * envelope `v1:<keyId>:<iv>:<authTag>:<ciphertext>`. Pass `options.secret` (the
 * raw `PAYLOAD_SECRET`) to encrypt under a specific secret instead.
 */
export function encrypt(this: CryptoContext, text: string, options?: EncryptOptions): string {
  const key = options?.secret
    ? resolveExplicitKey(this.encryptionKeyring, options.secret)
    : this.encryptionKeyring.active

  const iv = crypto.randomBytes(v1IvBytes)
  const cipher = crypto.createCipheriv(v1Algorithm, key.v1Key, iv)
  if (options?.aad !== undefined) {
    cipher.setAAD(Buffer.from(options.aad, 'utf8'))
  }

  const ciphertext = cipher.update(text, 'utf8', 'hex') + cipher.final('hex')
  const authTag = cipher.getAuthTag().toString('hex')

  return `${v1Prefix}:${key.keyId}:${iv.toString('hex')}:${authTag}:${ciphertext}`
}

/**
 * Decrypts a value produced by {@link encrypt}. Dispatches on format: v1
 * envelopes are authenticated (aes-256-gcm) and select their key by keyId from
 * the keyring; pre-v1 values fall back to aes-256-ctr unless `allowLegacyDecrypt`
 * is `false`. Pass `options.secret` to decrypt under a specific secret (e.g. to
 * read data encrypted under a previous secret during a rotation).
 */
export function decrypt(this: CryptoContext, hash: string, options?: DecryptOptions): string {
  if (hash.startsWith(`${v1Prefix}:`)) {
    const parts = hash.split(':')

    if (parts.length !== 5) {
      throw new Error('decrypt: malformed v1 envelope, expected "v1:keyId:iv:authTag:ciphertext".')
    }

    const [, keyId, ivHex, authTagHex, ciphertext] = parts

    if (!isHexOfBytes(ivHex!, v1IvBytes) || !isHexOfBytes(authTagHex!, v1TagBytes)) {
      throw new Error('decrypt: invalid v1 IV or GCM authentication tag length.')
    }

    const key = options?.secret
      ? resolveExplicitKey(this.encryptionKeyring, options.secret)
      : this.encryptionKeyring.byId[keyId!]

    if (!key) {
      throw new Error(
        `decrypt: no secret in the keyring matches key id "${keyId}". Add the secret that encrypted this value to config.previousSecrets.`,
      )
    }

    const decipher = crypto.createDecipheriv(v1Algorithm, key.v1Key, Buffer.from(ivHex!, 'hex'))
    decipher.setAuthTag(Buffer.from(authTagHex!, 'hex'))
    if (options?.aad !== undefined) {
      decipher.setAAD(Buffer.from(options.aad, 'utf8'))
    }

    // final() throws on a wrong key or tampered ciphertext.
    return decipher.update(ciphertext!, 'hex', 'utf8') + decipher.final('utf8')
  }

  if (options?.allowLegacyDecrypt === false) {
    throw new Error('decrypt: unauthenticated legacy aes-256-ctr ciphertext rejected.')
  }

  // Legacy aes-256-ctr is unauthenticated, so it cannot verify a key and a wrong
  // key returns garbage instead of throwing. We therefore intentionally use only
  // the explicit or active key here (never trial the keyring): a legacy value
  // written under a previous secret decrypts to garbage until rotateSecret
  // upgrades it to the authenticated v1 envelope. API key auth is unaffected
  // (it matches the HMAC apiKeyIndex, which is keyring-aware).
  const legacyKey = options?.secret ? deriveSecretKey(options.secret) : this.secret
  const iv = hash.slice(0, 32)
  const content = hash.slice(32)
  const decipher = crypto.createDecipheriv(legacyAlgorithm, legacyKey, Buffer.from(iv, 'hex'))

  return decipher.update(content, 'hex', 'utf8') + decipher.final('utf8')
}

/**
 * Re-encrypts a value that was encrypted under a previous secret: decrypts it
 * with `options.oldSecret`, then re-encrypts it with the active secret. Also
 * upgrades a legacy aes-256-ctr value to the v1 envelope.
 */
export function reencrypt(
  this: CryptoContext,
  hash: string,
  options: { aad?: string; oldSecret: string },
): string {
  const plaintext = decrypt.call(this, hash, { aad: options.aad, secret: options.oldSecret })
  return encrypt.call(this, plaintext, options.aad !== undefined ? { aad: options.aad } : undefined)
}
