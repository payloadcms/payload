import crypto from 'node:crypto'

import type { CollectionSlug } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { requireFileLocale } from './localizedFile.js'

type ClientUploadReceipt = {
  _objectKey?: string
  /** Signed data the storage adapter needs back after upload, such as a provider upload ID. */
  adapterData?: Record<string, unknown>
  allowOverwrite?: boolean
  collectionSlug: string
  expiresAt: number
  filename: string
  filePrefix: string
  locale?: string
  storageFilePath: string
  /** The upload session that stored the file. A save keeps the session's object while it runs. */
  uploadSessionID?: number | string
  userCollection: null | string
  userID: null | number | string
}

// Longer than the longest provider upload URL (GCS: five hours).
export const CLIENT_UPLOAD_RECEIPT_LIFETIME_MS = 6 * 60 * 60 * 1000
// Separates these signatures from any future receipt format.
const DOMAIN = 'payload-client-upload-receipt-v1'

/** Only collections with localized files bind uploads to a specific locale. */
export const getClientUploadLocale = ({
  collectionSlug,
  req,
}: {
  collectionSlug: string
  req: PayloadRequest
}): string | undefined => {
  const collection = req.payload.collections?.[collectionSlug as CollectionSlug]?.config
  if (!collection?.upload?.localized) {
    return undefined
  }
  return requireFileLocale({ collection, req })
}

export const createClientUploadReceipt = ({
  _objectKey,
  adapterData,
  allowOverwrite,
  collectionSlug,
  filename,
  filePrefix,
  req,
  storageFilePath,
  uploadSessionID,
}: {
  _objectKey?: string
  adapterData?: Record<string, unknown>
  allowOverwrite?: boolean
  collectionSlug: string
  filename: string
  filePrefix: string
  req: PayloadRequest
  storageFilePath: string
  uploadSessionID?: number | string
}): `${string}.${string}` => {
  const data: ClientUploadReceipt = {
    ...(_objectKey !== undefined && { _objectKey }),
    ...(adapterData !== undefined && { adapterData }),
    ...(allowOverwrite && { allowOverwrite: true }),
    collectionSlug,
    expiresAt: Date.now() + CLIENT_UPLOAD_RECEIPT_LIFETIME_MS,
    filename,
    filePrefix,
    locale: getClientUploadLocale({ collectionSlug, req }),
    storageFilePath,
    ...(uploadSessionID !== undefined && { uploadSessionID }),
    ...getUser(req),
  }

  return encodeReceipt({ data, secret: req.payload.secret })
}

/**
 * Signs a copy of a receipt with more `adapterData`, such as a provider ID that exists only after
 * the upload. Every other field, including the user and expiry, is kept from the original receipt.
 */
export const resignClientUploadReceipt = ({
  adapterData,
  collectionSlug,
  req,
  signedReceipt,
}: {
  adapterData: Record<string, unknown>
  /** Rejects a receipt issued for another collection. */
  collectionSlug?: string
  req: PayloadRequest
  signedReceipt: unknown
}): `${string}.${string}` => {
  const receipt = verifyClientUploadReceipt({ collectionSlug, req, signedReceipt })

  return encodeReceipt({
    data: { ...receipt, adapterData: { ...receipt.adapterData, ...adapterData } },
    secret: req.payload.secret,
  })
}

export const verifyClientUploadReceipt = ({
  collectionSlug,
  filename,
  req,
  signedReceipt,
}: {
  collectionSlug?: string
  filename?: string
  req: PayloadRequest
  signedReceipt: unknown
}): ClientUploadReceipt => {
  if (typeof signedReceipt !== 'string') {
    throwInvalidReference()
  }
  const [encodedReceipt, signature, extra] = signedReceipt.split('.')
  const expected = encodedReceipt ? sign({ encodedReceipt, secret: req.payload.secret }) : ''

  if (!encodedReceipt || !signature || extra || !equal({ actual: signature, expected })) {
    throwInvalidReference()
  }

  let decodedReceipt: unknown
  try {
    decodedReceipt = JSON.parse(Buffer.from(encodedReceipt, 'base64url').toString())
  } catch {
    throwInvalidReference()
  }

  const user = getUser(req)
  if (
    !isReceipt(decodedReceipt) ||
    decodedReceipt.expiresAt <= Date.now() ||
    decodedReceipt.userCollection !== user.userCollection ||
    decodedReceipt.userID !== user.userID ||
    (collectionSlug !== undefined && decodedReceipt.collectionSlug !== collectionSlug) ||
    (filename !== undefined && decodedReceipt.filename !== filename) ||
    decodedReceipt.locale !==
      getClientUploadLocale({ collectionSlug: decodedReceipt.collectionSlug, req })
  ) {
    throwInvalidReference()
  }

  return decodedReceipt
}

function throwInvalidReference(): never {
  throw new APIError('Invalid upload reference.', 400)
}

const getUser = (req: PayloadRequest) => ({
  userCollection: req.user?.collection ?? null,
  userID: req.user?.id ?? null,
})

const encodeReceipt = ({
  data,
  secret,
}: {
  data: ClientUploadReceipt
  secret: string
}): `${string}.${string}` => {
  const encodedReceipt = Buffer.from(JSON.stringify(data)).toString('base64url')

  return `${encodedReceipt}.${sign({ encodedReceipt, secret })}`
}

const sign = ({ encodedReceipt, secret }: { encodedReceipt: string; secret: string }) =>
  crypto.createHmac('sha256', `${DOMAIN}:${secret}`).update(encodedReceipt).digest('base64url')

const equal = ({ actual, expected }: { actual: string; expected: string }) => {
  const actualBuffer = Buffer.from(actual)
  const expectedBuffer = Buffer.from(expected)
  return (
    actualBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(actualBuffer, expectedBuffer)
  )
}

const isReceipt = (value: unknown): value is ClientUploadReceipt => {
  if (!value || typeof value !== 'object') {
    return false
  }
  const data = value as Partial<ClientUploadReceipt>
  return (
    (data._objectKey === undefined || typeof data._objectKey === 'string') &&
    (data.adapterData === undefined ||
      (typeof data.adapterData === 'object' &&
        data.adapterData !== null &&
        !Array.isArray(data.adapterData))) &&
    (data.allowOverwrite === undefined || typeof data.allowOverwrite === 'boolean') &&
    typeof data.collectionSlug === 'string' &&
    typeof data.expiresAt === 'number' &&
    Number.isFinite(data.expiresAt) &&
    typeof data.storageFilePath === 'string' &&
    typeof data.filePrefix === 'string' &&
    (data.locale === undefined || typeof data.locale === 'string') &&
    typeof data.filename === 'string' &&
    (data.uploadSessionID === undefined ||
      typeof data.uploadSessionID === 'string' ||
      (typeof data.uploadSessionID === 'number' && Number.isFinite(data.uploadSessionID))) &&
    (data.userCollection === null || typeof data.userCollection === 'string') &&
    (data.userID === null ||
      typeof data.userID === 'string' ||
      (typeof data.userID === 'number' && Number.isFinite(data.userID)))
  )
}
