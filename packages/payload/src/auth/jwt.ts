import { SignJWT } from 'jose/jwt/sign'

import { JWT_AUTH_VERSION } from './jwtAuth.js'

export type JWTHMACAlgorithm = 'HS256' | 'HS384' | 'HS512'

const textEncoder = new TextEncoder()

export const jwtSign = async ({
  algorithm = 'HS256',
  fieldsToSign,
  secret,
  tokenExpiration,
}: {
  algorithm?: JWTHMACAlgorithm
  fieldsToSign: Record<string, unknown>
  secret: string
  tokenExpiration: number
}) => {
  const secretKey = textEncoder.encode(secret)
  const issuedAt = Math.floor(Date.now() / 1000)
  const exp = issuedAt + tokenExpiration
  const token = await new SignJWT(fieldsToSign)
    .setProtectedHeader({ alg: algorithm, authVersion: JWT_AUTH_VERSION, typ: 'JWT' })
    .setIssuedAt(issuedAt)
    .setExpirationTime(exp)
    .sign(secretKey)
  return { exp, token }
}
