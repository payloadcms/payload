import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { parseDocumentID } from '../utilities/parseDocumentID.js'
import { getUploadWrites, startUploadWrite } from './fileVersioning/fileOperationManager.js'

export function getDocumentUploadKey({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): string {
  const payload = req.payload
  const parsed = parseDocumentID({ id, collectionSlug: collection.slug, payload })
  const databaseGeneratesID = !payload.collections[collection.slug]?.customIDType
  const caseInsensitiveID =
    databaseGeneratesID && (payload.db.name === 'mongoose' || payload.db.name === 'postgres')
  return JSON.stringify([
    'document',
    collection.slug,
    caseInsensitiveID ? String(parsed).toLowerCase() : String(parsed),
  ])
}

export class UploadConflict extends APIError {
  constructor({ document, req }: { document: boolean; req: PayloadRequest }) {
    super(req.t(document ? 'error:uploadDocumentBusy' : 'error:uploadFilenameBusy'), 409)
  }
}

export function tryStartUploadWrite({
  key,
  pending = 'pending',
  req,
}: {
  key: string
  pending?: 'pending' | symbol
  req: PayloadRequest
}): boolean {
  const held = getUploadWrites({ req })
  if (typeof pending === 'symbol' && held.get(key) === 'available') {
    held.set(key, pending)
    return true
  }
  if (!startUploadWrite({ key, req })) {
    return false
  }
  held.set(key, pending)
  return true
}

/** A locale write merges file maps read from the parent. Reject another merge using an older snapshot. */
export function startDocumentUploadWrite({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): (() => void) | undefined {
  if (!collection.upload?.localized) {
    return
  }
  const key = getDocumentUploadKey({ id, collection, req })
  const pending = Symbol('document write')
  if (!tryStartUploadWrite({ key, pending, req })) {
    throw new UploadConflict({ document: true, req })
  }
  const held = getUploadWrites({ req })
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
  const key = getDocumentUploadKey({ id, collection, req })
  const held = getUploadWrites({ req })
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
    typeof getUploadWrites({ req }).get(getDocumentUploadKey({ id, collection, req })) === 'symbol'
  ) {
    throw new UploadConflict({ document: true, req })
  }
}
