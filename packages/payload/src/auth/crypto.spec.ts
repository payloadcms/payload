import crypto from 'crypto'
import { describe, expect, it } from 'vitest'

import {
  buildEncryptionKey,
  buildEncryptionKeyring,
  decrypt,
  encrypt,
  reencrypt,
} from './crypto.js'
import { jwtSign } from './jwt.js'
import { authenticateLocalStrategy } from './strategies/local/authenticate.js'

const makeCryptoContext = (secrets: string[]) => {
  const encryptionKeyring = buildEncryptionKeyring(secrets)
  return {
    decrypt,
    encrypt,
    encryptionKeyring,
    reencrypt,
    secret: encryptionKeyring.active.legacyKey,
  }
}

describe('auth crypto hardening & performance', () => {
  it('reuses cached derived HKDF keys for identical secrets and active keyring entries', () => {
    const k1 = buildEncryptionKey('qpu-payload-secret-cache-key')
    const k2 = buildEncryptionKey('qpu-payload-secret-cache-key')
    expect(k1).toBe(k2)
  })

  it('enforces AAD binding and validates v1 IV and GCM authTag byte lengths', () => {
    const ctx = makeCryptoContext(['primary-secret-0123456789abcdef'])
    const sealed = ctx.encrypt('sensitive-payload', { aad: 'tenant:qpu' })

    expect(ctx.decrypt(sealed, { aad: 'tenant:qpu' })).toBe('sensitive-payload')
    expect(() => ctx.decrypt(sealed, { aad: 'tenant:other' })).toThrow()

    const parts = sealed.split(':')
    parts[2] = 'abcd'
    expect(() => ctx.decrypt(parts.join(':'))).toThrow(/IV or GCM authentication tag/)
  })

  it('forwards optional AAD through reencrypt during secret rotation', () => {
    const oldSecret = 'old-secret-0123456789abcdef0123456789'
    const newSecret = 'new-secret-0123456789abcdef0123456789'
    const prevCtx = makeCryptoContext([oldSecret])
    const sealedOld = prevCtx.encrypt('rotated-aad-payload', { aad: 'collection:users' })

    const nextCtx = makeCryptoContext([newSecret, oldSecret])
    const sealedNew = nextCtx.reencrypt(sealedOld, { aad: 'collection:users', oldSecret })

    expect(sealedNew).not.toBe(sealedOld)
    expect(nextCtx.decrypt(sealedNew, { aad: 'collection:users' })).toBe('rotated-aad-payload')
    expect(() => nextCtx.decrypt(sealedNew, { aad: 'collection:other' })).toThrow(/authenticate/i)
    expect(() => nextCtx.reencrypt(sealedOld, { aad: 'collection:other', oldSecret })).toThrow(
      /authenticate/i,
    )
  })

  it('rejects unauthenticated legacy aes-256-ctr ciphertexts when allowLegacyDecrypt is false', () => {
    const ctx = makeCryptoContext(['legacy-secret-0123456789abcdef'])
    const iv = crypto.randomBytes(16)
    const cipher = crypto.createCipheriv('aes-256-ctr', ctx.secret, iv)
    const legacy =
      iv.toString('hex') + cipher.update('legacy-text', 'utf8', 'hex') + cipher.final('hex')

    expect(ctx.decrypt(legacy)).toBe('legacy-text')
    expect(() => ctx.decrypt(legacy, { allowLegacyDecrypt: false })).toThrow(/legacy/)
  })

  it('supports HS384 and HS512 algorithms in jwtSign while preserving HS256 default', async () => {
    const defaultJwt = await jwtSign({
      fieldsToSign: { id: 'u1' },
      secret: 'jwt-signing-secret-0123456789abcdef',
      tokenExpiration: 60,
    })
    const cnsaJwt = await jwtSign({
      algorithm: 'HS384',
      fieldsToSign: { id: 'u1' },
      secret: 'jwt-signing-secret-0123456789abcdef',
      tokenExpiration: 60,
    })

    const defaultHeader = JSON.parse(
      Buffer.from(defaultJwt.token.split('.')[0]!, 'base64url').toString(),
    )
    const cnsaHeader = JSON.parse(Buffer.from(cnsaJwt.token.split('.')[0]!, 'base64url').toString())
    expect(defaultHeader.alg).toBe('HS256')
    expect(cnsaHeader.alg).toBe('HS384')
  })

  it('rejects malformed non-hex stored password hashes prior to timingSafeEqual', async () => {
    const res = await authenticateLocalStrategy({
      doc: {
        id: 'u1',
        hash: 'pbkdf2-sha256-100k-v1:zzzz-not-valid-hex',
        salt: '0123456789abcdef',
      },
      password: 'any-password',
      passwordHashIterations: 100000,
    })
    expect(res).toBeNull()
  })
})
