import { createHash, randomUUID } from 'node:crypto'

import type { CollectionConfig, SanitizedCollectionConfig } from '../collections/config/types.js'
import type { CollectionSlug } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { ValidationError } from '../errors/ValidationError.js'
import { hasActiveTransaction } from '../utilities/initTransaction.js'
import { deferFileCleanup, getUploadReservations } from './fileVersioning/fileOperationManager.js'

/** A route or parent is already held by another upload. The HTTP API must preserve the conflict status. */
export class UploadReservationConflict extends APIError {
  constructor({ document, req }: { document: boolean; req: PayloadRequest }) {
    super(document ? req.t('general:documentLocked') : req.t('error:valueMustBeUnique'), 409)
    this.name = 'UploadReservationConflict'
  }
}

export const filenameReservationsSlug = 'payload-upload-reservations'
const collection = filenameReservationsSlug as CollectionSlug
const deny = () => false

export const getFilenameReservationsCollection = (): CollectionConfig => ({
  slug: filenameReservationsSlug,
  access: { create: deny, delete: deny, read: deny, update: deny },
  admin: { hidden: true },
  authorship: false,
  fields: [
    { name: 'id', type: 'text', required: true },
    { name: 'owner', type: 'text', required: true },
  ],
  graphQL: false,
  lockDocuments: false,
  versions: false,
})

function reservationID(parts: (number | string)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/** Hold a route until its write finishes. The owner token prevents a late cleanup from releasing a newer writer's claim. */
export async function tryReserveUploadKey({
  parts,
  pending = 'pending',
  req,
}: {
  parts: (number | string)[]
  pending?: 'pending' | symbol
  req: PayloadRequest
}): Promise<boolean> {
  const reservationKey = reservationID(parts)
  const held = getUploadReservations({ req })
  if (held.has(reservationKey)) {
    if (parts[0] === 'document' && held.get(reservationKey) === 'available') {
      held.set(reservationKey, pending)
      return true
    }
    return false
  }
  const { db } = req.payload
  // Use the primary key, which remains unique even while MongoDB builds secondary indexes.
  if (
    await db.findOne({
      collection,
      req,
      select: { id: true },
      where: { id: { equals: reservationKey } },
    })
  ) {
    return false
  }
  const owner = randomUUID()
  try {
    await db.create({ collection, data: { id: reservationKey, owner }, req, returning: false })
  } catch (error) {
    const cause = error instanceof Error && error.cause ? error.cause : error
    const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
    if (code === 112 || code === 'SQLITE_BUSY' || code === '40001' || code === '40P01') {
      throw new UploadReservationConflict({ document: parts[0] === 'document', req })
    }
    if (!(error instanceof ValidationError) && code !== 'SQLITE_CONSTRAINT_PRIMARYKEY') {
      throw error
    }
    // A failed unique insert can abort the surrounding PostgreSQL or MongoDB transaction.
    if (await hasActiveTransaction({ req })) {
      throw new UploadReservationConflict({ document: parts[0] === 'document', req })
    }
    return false
  }
  held.set(reservationKey, pending)
  await deferFileCleanup({
    cleanup: async () => {
      await db.deleteMany({
        collection,
        where: { and: [{ id: { equals: reservationKey } }, { owner: { equals: owner } }] },
      })
    },
    req,
    shouldCleanupAfterFailure: true,
  })
  return true
}

/** A locale write merges file maps read from the parent. Reject another merge using an older snapshot. */
export async function reserveUploadDocument({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): Promise<(() => void) | undefined> {
  if (!collection.upload?.localized) {
    return
  }
  const parts = ['document', collection.slug, String(id)]
  const pending = Symbol('document reservation')
  if (!(await tryReserveUploadKey({ parts, pending, req }))) {
    throw new UploadReservationConflict({ document: true, req })
  }
  const held = getUploadReservations({ req })
  const key = reservationID(parts)
  // Keep the database claim until the outer operation ends. Only its current writer can finish this attempt.
  return () => {
    if (held.get(key) === pending) {
      held.set(key, 'available')
    }
  }
}

/** Let a subsequent hook read and write the newly persisted state within this request. */
export function markUploadDocumentSaved({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): void {
  if (!collection.upload?.localized) {
    return
  }
  const key = reservationID(['document', collection.slug, String(id)])
  const held = getUploadReservations({ req })
  if (held.has(key)) {
    held.set(key, 'available')
  }
}

/** Reject an overlapping nested Local API update before it mutates the outer request or starts a transaction. */
export function assertNestedUploadCanStart({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): void {
  if (
    typeof getUploadReservations({ req }).get(
      reservationID(['document', collection.slug, String(id)]),
    ) === 'symbol'
  ) {
    throw new UploadReservationConflict({ document: true, req })
  }
}
