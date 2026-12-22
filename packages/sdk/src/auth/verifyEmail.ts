import type { AuthCollectionSlug, PayloadTypesShape } from 'payload'

import type { PayloadSDK } from '../index.js'

import { encodePathSegment } from '../utilities/encodePathSegment.js'

export type VerifyEmailOptions<T extends PayloadTypesShape, TSlug extends AuthCollectionSlug<T>> = {
  collection: TSlug
  token: string
}

export async function verifyEmail<T extends PayloadTypesShape, TSlug extends AuthCollectionSlug<T>>(
  sdk: PayloadSDK<T>,
  options: VerifyEmailOptions<T, TSlug>,
  init?: RequestInit,
): Promise<{ message: string }> {
  const response = await sdk.request({
    init,
    method: 'POST',
    path: `/${encodePathSegment({ segment: options.collection })}/verify/${encodePathSegment({ segment: options.token })}`,
  })

  return response.json()
}
