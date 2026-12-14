import crypto from 'node:crypto'
import path from 'node:path'

import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { CollectionSlug, TypedLocale } from '../../index.js'
import type { PayloadRequest, Where } from '../../types/index.js'
import type { UploadInstructions } from '../types.js'
import type {
  ClientUploadSession,
  ProviderState,
  ReconciledSegments,
  ReservedObject,
  SegmentedUploadCapability,
  UploadSegment,
  UploadSegmentRequest,
  UploadSessionCommittingResult,
  UploadSessionDoc,
  UploadSessionError,
  UploadSessionOperation,
  UploadSessionSaveOptions,
} from './types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { createOperation } from '../../collections/operations/create.js'
import { updateByIDOperation } from '../../collections/operations/updateByID.js'
import { combineQueries } from '../../database/combineQueries.js'
import { APIError, Forbidden, NotFound, ValidationError } from '../../errors/index.js'
import { sanitizeLocales } from '../../utilities/addLocalesToRequest.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'
import { hasActiveTransaction } from '../../utilities/initTransaction.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { assertClientUploadAllowed } from '../assertClientUploadAllowed.js'
import { checkFileMetadataRestrictions } from '../checkFileRestrictions.js'
import {
  CLIENT_UPLOAD_RECEIPT_LIFETIME_MS,
  createClientUploadReceipt,
  getClientUploadLocale,
} from '../clientUploadReceipt.js'
import {
  documentUploadSessionID,
  shareFileOperationScope,
} from '../fileVersioning/fileOperationManager.js'
import { getVerifiedProviderOriginal } from '../generateFileData/utils/getUploadStorage.js'
import { getFileFromUploadInstructions } from '../getFileFromUploadInstructions.js'
import { uploadRequiresServerValidation } from '../getFileTypeIdentity.js'
import { getDocumentUploadKey } from '../inFlightUploads.js'
import { planSegments } from './planSegments.js'
import { uploadSessionsCollectionSlug } from './slug.js'

const DEFAULT_EXPIRES_IN = 7 * 24 * 60 * 60 * 1000
const DEFAULT_MAX_ACTIVE = 10
const LEASE_MS = 10 * 60 * 1000
const INSTRUCTION_EXPIRES_IN_SECONDS = 15 * 60
/**
 * How long after a session ends a segment can still land in staging: its URL lasts
 * `INSTRUCTION_EXPIRES_IN_SECONDS`, and a send that started just before that can still be arriving.
 */
const LATE_SEGMENT_WINDOW_MS = 60 * 60 * 1000
/**
 * Late staging cleanups a session gets before core stops retrying. Staged segments it leaves
 * behind are never read again, so a bucket lifecycle rule can remove them.
 */
const MAX_STAGING_CLEANUP_ATTEMPTS = 5
const MAX_FILENAME_RESERVATION_ATTEMPTS = 3
const MAX_INTENT_BYTES = 256 * 1024
const SWEEP_BATCH_SIZE = 10

const slug = uploadSessionsCollectionSlug as CollectionSlug

export const usesUploadVersionLock = ({
  collection,
}: {
  collection: SanitizedCollectionConfig
}): boolean =>
  Boolean(
    collection.upload?.localized &&
    collection.upload.uploadInstructions?.segmented &&
    hasDraftsEnabled(collection),
  )

/** Hold a database transaction on the parent until the restore writes or the new session is visible. */
export async function withUploadVersionLock<T>({
  id,
  collection,
  req,
  requireLock,
  write,
}: {
  collection: SanitizedCollectionConfig
  id: number | string | undefined
  req: PayloadRequest
  requireLock?: boolean
  write: (req: PayloadRequest) => Promise<T>
}): Promise<T> {
  if (id === undefined || !usesUploadVersionLock({ collection })) {
    return write(req)
  }
  const callerHasTransaction = await hasActiveTransaction({ req })
  const transactionReq = callerHasTransaction ? req : isolateObjectProperty(req, 'transactionID')
  if (requireLock && transactionReq !== req) {
    shareFileOperationScope({ owner: req, req: transactionReq })
  }
  const { db } = req.payload
  try {
    const started = await db.lockUploadVersionParent?.({
      id,
      collection: collection.slug,
      req: transactionReq,
    })
    if (started === undefined && requireLock) {
      throw new APIError(req.t('error:uploadRestoreRequiresTransactions'), 409)
    }
    const result = await write(transactionReq)
    if (started) {
      await db.commitTransaction(transactionReq.transactionID!)
    }
    return result
  } catch (err) {
    if (!callerHasTransaction && transactionReq.transactionID) {
      // This short database transaction can run inside another operation's file scope.
      // Only the owner of that scope can decide which staged files to remove.
      await db.rollbackTransaction(transactionReq.transactionID)
    }
    throw err
  } finally {
    if (!callerHasTransaction) {
      delete transactionReq.transactionID
    }
  }
}

export type CreateUploadSessionArgs = {
  collectionSlug: string
  docPrefix?: string
  file: {
    filename: string
    lastModified?: number
    mimeType: string
    size: number
  }
  operation: UploadSessionOperation
  req: PayloadRequest
  targetID?: string
}

/**
 * Starts a durable upload. Every check that does not contact storage runs first, so a refused
 * request leaves nothing behind. The session is then persisted before storage is contacted so an
 * initiated provider upload can never become untracked. A temporary initiation failure is retried
 * by the next instructions request; a permanent one marks the session `failed`.
 */
export const createUploadSession = async ({
  collectionSlug,
  docPrefix,
  file,
  operation,
  req,
  targetID,
}: CreateUploadSessionArgs): Promise<ClientUploadSession> => {
  const owner = getOwner(req)
  const { collection, segmented } = getSegmentedCollection({ collectionSlug, req })

  const fileLocale = getClientUploadLocale({ collectionSlug, req })

  if (operation === 'update' && !targetID) {
    throw new APIError('Replacing a file requires a target document ID.', 400)
  }

  const targetDocumentID = await assertTargetAccess({ collectionSlug, operation, req, targetID })
  await segmented.authorize?.({ collectionSlug, req })

  assertClientUploadAllowed({
    collection: collection.config,
    filename: file.filename,
    mimeType: file.mimeType,
  })

  if (
    uploadRequiresServerValidation({
      allowRestrictedFileTypes: collection.config.upload.allowRestrictedFileTypes,
      filename: file.filename,
      mimeType: file.mimeType,
    })
  ) {
    throw new APIError('This file type must be uploaded through Payload.', 400)
  }

  const fileSizeLimit = req.payload.config.upload.limits?.fileSize

  if (fileSizeLimit && file.size > fileSizeLimit) {
    throw new APIError('Exceeded file size limit.', 400)
  }

  await checkFileMetadataRestrictions({
    collection: collection.config,
    filename: file.filename,
    filesize: file.size,
    mimeType: file.mimeType,
    req,
  })

  // Listing also reconciles objects already claimed by a document so they do not count as unfinished.
  const { length: activeSessionCount } = await listUploadSessions({ req })
  const maxActive = req.payload.config.upload.sessions?.maxActive ?? DEFAULT_MAX_ACTIVE

  if (activeSessionCount >= maxActive) {
    throw new APIError(
      `You have ${activeSessionCount} unfinished uploads. Finish or cancel one to start another.`,
      429,
    )
  }

  const { concurrency, segments } = planSegments({
    collectionTransfer: collection.config.upload.transfer,
    globalTransfer: req.payload.config.upload.transfer,
    limits: segmented.limits,
    size: file.size,
  })

  const now = new Date()
  const expiresIn = req.payload.config.upload.sessions?.expiresIn ?? DEFAULT_EXPIRES_IN

  const activeTarget =
    collection.config.upload.localized && operation === 'update' && targetDocumentID
      ? getDocumentUploadKey({ id: targetDocumentID, collection: collection.config, req })
      : undefined
  let session: UploadSessionDoc
  try {
    session = await withUploadVersionLock({
      id: activeTarget ? targetDocumentID : undefined,
      collection: collection.config,
      req,
      write: async (sessionReq) => {
        if (activeTarget && targetDocumentID) {
          await assertNoCompetingUploadSession({
            id: targetDocumentID,
            collection: collection.config,
            req: sessionReq,
            startingSession: true,
          })
        }
        return (await req.payload.db.create({
          collection: slug,
          data: {
            ...(activeTarget && { activeTarget }),
            collectionSlug,
            createdAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + expiresIn).toISOString(),
            file: {
              filename: file.filename,
              lastModified: file.lastModified,
              mimeType: file.mimeType,
              size: file.size,
            },
            lastActivityAt: now.toISOString(),
            operation,
            ownerCollection: owner.ownerCollection,
            ownerID: owner.ownerID,
            reservationKey: getReservationKey(),
            status: 'pending',
            storage: { docPrefix, locale: fileLocale, object: null, providerState: null },
            targetID: (activeTarget ? targetDocumentID : targetID) ?? null,
            transfer: { concurrency, segments },
            updatedAt: now.toISOString(),
          },
          req: sessionReq,
        })) as UploadSessionDoc
      },
    })
  } catch (err) {
    if (
      activeTarget &&
      err instanceof ValidationError &&
      err.data.errors.some(({ path }) => path === 'activeTarget' || path === 'active_target')
    ) {
      throw new APIError(req.t('error:uploadSessionBusy'), 409)
    }
    throw err
  }

  // The session is new and its ID has not been returned yet, so no other request can hold it.
  try {
    session = await initiateWithUniqueFilename({ req, segmented, session })
  } catch (err) {
    const isPermanent = isPermanentError(err)

    if (!(err instanceof APIError)) {
      req.payload.logger.error({ err, msg: 'Failed to initiate upload session storage' })
    }

    session = await recordError({
      error: toSessionError({ err, retryable: !isPermanent }),
      req,
      session,
    })

    if (isPermanent) {
      await updateSession({ data: { status: 'failed' }, req, session })
      throw err
    }
  }

  return toClientSession({ session })
}

export const getUploadSession = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<ClientUploadSession> => {
  const session = await reconcileClaimedObject({
    req,
    session: await findOwnedSession({ id, req }),
  })

  return toClientSession({ session })
}

/** Returns the current user's unfinished sessions. */
export const listUploadSessions = async ({
  req,
}: {
  req: PayloadRequest
}): Promise<ClientUploadSession[]> => {
  const owner = getOwner(req)

  await sweepUploadSessions({ req })

  const { docs } = await req.payload.db.find<UploadSessionDoc>({
    collection: slug,
    limit: 0,
    pagination: false,
    req,
    sort: '-lastActivityAt',
    where: { and: [ownerWhere(owner), { status: { in: ['pending', 'active'] } }] },
  })

  const sessions: ClientUploadSession[] = []

  for (const doc of docs) {
    const session = await reconcileClaimedObject({ req, session: doc })

    if (session.status === 'pending' || session.status === 'active') {
      sessions.push(toClientSession({ session }))
    }
  }

  return sessions
}

/**
 * Returns signed requests for the next window of segments the provider has not confirmed.
 * Progress always comes from provider reconciliation, never from the client.
 */
export const getUploadSessionInstructions = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<{ requests: UploadSegmentRequest[]; session: ClientUploadSession }> => {
  let session = await findOwnedSession({ id, req })

  assertResumable({ session })
  await assertSessionAccess({ req, session })

  const { segmented } = getSegmentedCollection({ collectionSlug: session.collectionSlug, req })

  session = await ensureInitiated({ req, segmented, session })

  if (session.storageCompletedAt) {
    return { requests: [], session: toClientSession({ session }) }
  }

  const storage = getInitiatedStorage({ session })
  const reconciled = await reconcileSegments({ ...storage, req, segmented, session })

  const missingSegments = getMissingSegments({ reconciled, segments: session.transfer.segments })
  const windowSize = session.transfer.concurrency * 2

  const requests = missingSegments.length
    ? await segmented.getSegmentRequests({
        collectionSlug: session.collectionSlug,
        expiresIn: INSTRUCTION_EXPIRES_IN_SECONDS,
        mimeType: session.file.mimeType,
        ...storage,
        req,
        segments: missingSegments.slice(0, windowSize),
      })
    : []

  // A cancel or completion may have run while storage was being read; never undo it.
  session = await updateResumableSession({
    data: { error: null, lastActivityAt: new Date().toISOString(), status: 'active' },
    req,
    session,
  })

  return {
    requests,
    session: toClientSession({ reconciled, session }),
  }
}

/**
 * Commits the provider upload and returns a file reference for a normal document create or
 * update request. Safe to call repeatedly: once storage is complete it only mints a new receipt.
 */
export const completeUploadSessionStorage = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<
  { file: UploadInstructions['file']; session: ClientUploadSession } | UploadSessionCommittingResult
> => {
  let session = await findOwnedSession({ id, req })

  assertResumable({ session })
  await assertSessionAccess({ req, session })

  // Once storage is committed this only mints a fresh receipt, so concurrent calls are safe.
  if (!session.storageCompletedAt) {
    session = await claimLease({ req, session })

    try {
      session = await commitStorage({ req, session })
    } finally {
      session = await updateSession({ data: { finalizingUntil: null }, req, session })
    }

    if (!session.storageCompletedAt) {
      return { committing: true, session: toClientSession({ session }) }
    }
  }

  const file = createFileReference({ req, session })

  // Recorded before the reference is returned, and only while the session is still resumable,
  // so a cancel either sees this reference and keeps the object, or the reference is never sent.
  session = await updateResumableSession({
    data: {
      fileReferencesValidUntil: new Date(
        Date.now() + CLIENT_UPLOAD_RECEIPT_LIFETIME_MS,
      ).toISOString(),
    },
    req,
    session,
  })

  return { file, session: toClientSession({ session }) }
}

/** Holds a localized update's target through the form's document write, hooks and transaction. */
export async function withUploadSessionFormSave<T extends { id: number | string }>({
  id,
  collection,
  req,
  save,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
  save: () => Promise<T>
}): Promise<T> {
  const sessionID = collection.upload?.localized
    ? getVerifiedProviderOriginal({ file: req.file, req })?.uploadSessionID
    : undefined
  if (sessionID === undefined) {
    return save()
  }

  let session = await findOwnedSession({ id: String(sessionID), req })
  if (
    session.operation !== 'update' ||
    (session.status !== 'pending' && session.status !== 'active')
  ) {
    return save()
  }
  if (session.activeTarget !== getDocumentUploadKey({ id, collection, req })) {
    throw new APIError('Invalid upload reference.', 400)
  }

  session = await claimLease({ documentSavePending: true, req, session })
  let renewal: Promise<void> | undefined
  // Renew outside the document transaction so other requests can see a long-running save.
  const timer = setInterval(() => {
    if (!renewal) {
      renewal = updateFormSaveLease({
        data: { finalizingUntil: new Date(Date.now() + LEASE_MS).toISOString() },
        req,
        session,
      })
        .then((renewed) => {
          session = renewed
        })
        .catch((err) => {
          req.payload.logger.error({ err, msg: 'Failed to renew the form upload session lease' })
        })
        .finally(() => {
          renewal = undefined
        })
    }
  }, LEASE_MS / 3)
  timer.unref?.()

  let doc: T | undefined
  try {
    doc = await save()
    return doc
  } finally {
    clearInterval(timer)
    await renewal
    if (doc) {
      await completeFormSave({ documentID: String(doc.id), req, session })
    } else {
      await updateFormSaveLease({
        data: { finalizingUntil: null, status: 'pending' },
        req,
        session,
      }).catch((err) => {
        req.payload.logger.error({ err, msg: 'Failed to release the form upload session lease' })
      })
    }
  }
}

/**
 * Stores document data the user has already submitted while the upload is still running, so the
 * save can be finished by `completeUploadSession` after navigation or a reload. This is
 * submitted data, not a draft of unsaved form state.
 */
export const setUploadSessionIntent = async ({
  id,
  data,
  draft,
  options,
  req,
}: {
  data: Record<string, unknown>
  draft?: boolean
  id: string
  options?: UploadSessionSaveOptions
  req: PayloadRequest
}): Promise<ClientUploadSession> => {
  const session = await findOwnedSession({ id, req })

  assertResumable({ session })
  await assertSessionAccess({
    req,
    requestedLocale: options?.locale ?? req.searchParams?.get('locale') ?? undefined,
    session,
  })

  if (new TextEncoder().encode(JSON.stringify({ data, options })).byteLength > MAX_INTENT_BYTES) {
    throw new APIError('Document data is too large to keep with the upload.', 413)
  }

  return toClientSession({
    session: await updateSession({
      data: { intent: { data, draft, options, submittedAt: new Date().toISOString() } },
      req,
      session,
    }),
  })
}

/**
 * Drops stored document data that is no longer needed, e.g. once the form that stored it saves
 * the document itself. A later recovery then offers to finish saving instead of saving on its own.
 */
export const clearUploadSessionIntent = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<ClientUploadSession> => {
  const session = await findOwnedSession({ id, req })

  assertResumable({ session })
  await assertSessionAccess({ req, session })

  return toClientSession({
    session: await updateResumableSession({ data: { intent: null }, req, session }),
  })
}

/**
 * Commits storage and creates or updates the target document in one call. Used by bulk upload
 * and by recovery after a reload, where there is no form submit to carry the file reference.
 * Without `data`, the intent stored by `setUploadSessionIntent` is used.
 */
export const completeUploadSession = async ({
  id,
  data: dataArg,
  draft: draftArg,
  options: optionsArg,
  req,
}: {
  data?: Record<string, unknown>
  draft?: boolean
  id: string
  options?: UploadSessionSaveOptions
  req: PayloadRequest
}): Promise<
  { doc: Record<string, unknown>; session: ClientUploadSession } | UploadSessionCommittingResult
> => {
  let session = await findOwnedSession({ id, req })

  const { data, draft, options } = dataArg
    ? { data: dataArg, draft: draftArg, options: optionsArg }
    : (session.intent ?? {})

  // A background completion can arrive from a page showing another locale.
  applySessionLocale({
    req,
    requestedLocale:
      options?.locale ?? (dataArg ? (req.searchParams?.get('locale') ?? undefined) : undefined),
    session,
  })
  applySaveOptions({ options, req })

  if (session.status === 'completed' && session.documentID) {
    return {
      doc: await findTargetDocument({ id: session.documentID, req, session }),
      session: toClientSession({ session }),
    }
  }

  assertResumable({ session })
  await assertSessionAccess({ req, session })

  if (!data) {
    throw new APIError('Document data is required to finish this upload.', 400)
  }

  session = await claimLease({ req, session })

  try {
    session = await commitStorage({ req, session })

    if (!session.storageCompletedAt) {
      return { committing: true, session: toClientSession({ session }) }
    }

    // A previous attempt may have created the document and crashed before recording it.
    const claimedDocument = session.storage.documentSavePending
      ? null
      : await findDocumentByObjectKey({ req, session })

    if (claimedDocument) {
      session = await markCompleted({ documentID: String(claimedDocument.id), req, session })

      return {
        doc: await findTargetDocument({ id: String(claimedDocument.id), req, session }),
        session: toClientSession({ session }),
      }
    }

    const collection = req.payload.collections[session.collectionSlug]!

    req.file = await getFileFromUploadInstructions({
      collectionSlug: session.collectionSlug,
      file: createFileReference({ req, session }),
      req,
      targetID: session.targetID ?? undefined,
    })

    const doc =
      session.operation === 'create'
        ? await createOperation({
            collection,
            data: data as never,
            draft,
            publishAllLocales: options?.publishAllLocales,
            req,
          })
        : await updateByIDOperation({
            id: session.targetID!,
            collection,
            data: data as never,
            draft,
            publishAllLocales: options?.publishAllLocales,
            req,
          })

    session = await markCompleted({ documentID: String(doc.id), req, session })

    return { doc, session: toClientSession({ session }) }
  } catch (err) {
    session = await recordError({ error: toSessionError({ err }), req, session })
    throw err
  } finally {
    // Release the claim. A `failed` session (e.g. a size mismatch) stays failed.
    if (session.status === 'active') {
      await updateSession({ data: { finalizingUntil: null, status: 'pending' }, req, session })
    }
  }
}

/** Cancels an unfinished session and releases provider storage. Provider not-found counts as success. */
export const cancelUploadSession = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<ClientUploadSession> => {
  // The object may already belong to a document created through a normal form submit.
  const session = await reconcileClaimedObject({
    req,
    session: await findOwnedSession({ id, req }),
  })

  if (session.status === 'completed') {
    throw new APIError('A completed upload cannot be cancelled.', 409)
  }

  if (session.status === 'cancelled') {
    return toClientSession({ session })
  }

  // A completion that holds the lease may already have committed the object, so cancelling
  // waits for it instead of deleting the object from under it. A failed session cannot be
  // completing, so it needs no lease.
  const cancellableSession =
    session.status === 'failed' ? session : await claimLease({ req, session })

  const cancelledSession = await endSession({
    data: { cancelledAt: new Date().toISOString(), cancelReason: 'user', status: 'cancelled' },
    req,
    session: cancellableSession,
  })

  return toClientSession({
    session: await cleanupSessionStorage({ req, session: cancelledSession }),
  })
}

/**
 * Expires overdue sessions and retries unfinished provider cleanup in bounded batches. Runs
 * opportunistically on session create and list so cleanup works without a jobs runner.
 */
const sweepUploadSessions = async ({ req }: { req: PayloadRequest }): Promise<void> => {
  const now = new Date().toISOString()

  // Separate batches, so sessions whose cleanup keeps failing can never crowd out expiry.
  const { docs: expiredSessions } = await req.payload.db.find<UploadSessionDoc>({
    collection: slug,
    limit: SWEEP_BATCH_SIZE,
    pagination: false,
    req,
    sort: 'expiresAt',
    where: {
      and: [{ status: { in: ['pending', 'active'] } }, { expiresAt: { less_than: now } }],
    },
  })

  // Failed sessions may hold provider state, e.g. a multipart upload whose size did not match.
  // A failed cleanup attempt bumps `updatedAt`, so oldest-first rotates stuck sessions to the back.
  // Sessions whose file references are still valid wait without a cleanup attempt, so they are
  // left out instead of filling the batch.
  const { docs: uncleanedSessions } = await req.payload.db.find<UploadSessionDoc>({
    collection: slug,
    limit: SWEEP_BATCH_SIZE,
    pagination: false,
    req,
    sort: 'updatedAt',
    where: {
      and: [
        { status: { in: ['cancelled', 'failed'] } },
        { cleanupCompletedAt: { exists: false } },
        {
          or: [
            { fileReferencesValidUntil: { exists: false } },
            { fileReferencesValidUntil: { equals: null } },
            { fileReferencesValidUntil: { less_than: now } },
          ],
        },
      ],
    },
  })

  // A segment sent just before a session ended can land in staging after its cleanup, so the
  // adapter cleans staging once more when the session's segment URLs have expired.
  const { docs: lateStagingSessions } = await req.payload.db.find<UploadSessionDoc>({
    collection: slug,
    limit: SWEEP_BATCH_SIZE,
    pagination: false,
    req,
    sort: 'stagingCleanupDueAt',
    where: { stagingCleanupDueAt: { less_than: now } },
  })

  for (const doc of [...expiredSessions, ...uncleanedSessions]) {
    await sweepSession({ req, session: doc })
  }

  for (const doc of lateStagingSessions) {
    await cleanupLateStaging({ req, session: doc })
  }
}

/**
 * Applies the original save's request options the way the create and update endpoints read them
 * from the query string, so a save finished from the session targets the same locale and edits.
 */
const applySaveOptions = ({
  options,
  req,
}: {
  options?: UploadSessionSaveOptions
  req: PayloadRequest
}): void => {
  if (options?.locale) {
    const { fallbackLocale, locale } = sanitizeLocales({
      fallbackLocale: options.fallbackLocale as never,
      locale: options.locale,
      localization: req.payload.config.localization,
    })

    req.locale = locale
    req.fallbackLocale = fallbackLocale
  }

  if (options?.uploadEdits) {
    req.query = { ...req.query, uploadEdits: options.uploadEdits }
  }
}

const getOwner = (req: PayloadRequest) => {
  if (!req.user) {
    throw new Forbidden(req.t)
  }

  return { ownerCollection: req.user.collection, ownerID: String(req.user.id) }
}

const ownerWhere = ({
  ownerCollection,
  ownerID,
}: {
  ownerCollection: string
  ownerID: string
}): Where => ({
  and: [{ ownerCollection: { equals: ownerCollection } }, { ownerID: { equals: ownerID } }],
})

const getSegmentedCollection = ({
  collectionSlug,
  req,
}: {
  collectionSlug: string
  req: PayloadRequest
}) => {
  const collection = req.payload.collections[collectionSlug]
  const segmented = collection?.config.upload?.uploadInstructions?.segmented

  if (!collection?.config.upload || !segmented) {
    throw new APIError(`Collection ${collectionSlug} does not support upload sessions.`, 400)
  }

  return {
    collection: collection as {
      config: { upload: NonNullable<typeof collection.config.upload> }
    } & typeof collection,
    segmented,
  }
}

/**
 * Re-runs collection access on every session action because permissions can change during a
 * multi-day transfer. Replacement also requires the target document to pass update access.
 */
const assertTargetAccess = async ({
  collectionSlug,
  operation,
  req,
  targetID,
}: {
  collectionSlug: string
  operation: UploadSessionOperation
  req: PayloadRequest
  targetID?: string
}): Promise<string | undefined> => {
  const collectionConfig = req.payload.collections[collectionSlug]?.config

  if (!collectionConfig) {
    throw new Forbidden(req.t)
  }

  if (operation === 'create') {
    await executeAccess({ slug: collectionSlug, req }, collectionConfig.access.create)
    return
  }

  const accessResult = await executeAccess(
    { id: targetID, slug: collectionSlug, req },
    collectionConfig.access.update,
  )

  const target = await req.payload.db.findOne({
    collection: collectionSlug,
    req,
    where: combineQueries({ id: { equals: targetID } }, accessResult),
  })

  if (!target) {
    throw new Forbidden(req.t)
  }
  return String(target.id)
}

/** Use the recorded destination for transfer and recovery even after the editor switches locales. */
const applySessionLocale = ({
  req,
  requestedLocale,
  session,
}: {
  req: PayloadRequest
  requestedLocale?: string
  session: UploadSessionDoc
}): void => {
  const collection = req.payload.collections[session.collectionSlug as CollectionSlug]?.config
  if (!collection?.upload?.localized) {
    return
  }
  const { locale } = session.storage
  const { localization } = req.payload.config
  if (
    !locale ||
    !localization ||
    !localization.localeCodes.includes(locale) ||
    (requestedLocale !== undefined && requestedLocale !== locale)
  ) {
    throw new APIError('Invalid upload reference.', 400)
  }
  req.locale = locale as TypedLocale
}

/** Re-runs collection and adapter access for an existing session. */
const assertSessionAccess = async ({
  req,
  requestedLocale,
  session,
}: {
  req: PayloadRequest
  requestedLocale?: string
  session: UploadSessionDoc
}): Promise<void> => {
  applySessionLocale({ req, requestedLocale, session })
  await assertTargetAccess({ ...session, req, targetID: session.targetID ?? undefined })

  const { segmented } = getSegmentedCollection({ collectionSlug: session.collectionSlug, req })

  await segmented.authorize?.({ collectionSlug: session.collectionSlug, req })
}

/**
 * Adapters signal failures a retry cannot fix with a 4xx `APIError`. Timeouts and throttling
 * are temporary even though they use 4xx codes.
 */
const isPermanentError = (err: unknown): boolean =>
  err instanceof APIError &&
  err.status >= 400 &&
  err.status < 500 &&
  ![408, 429].includes(err.status)

/** Sessions belonging to someone else are reported as missing so their existence is not revealed. */
const findOwnedSession = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<UploadSessionDoc> => {
  const session = await req.payload.db.findOne<UploadSessionDoc>({
    collection: slug,
    req,
    where: { and: [{ id: { equals: id } }, ownerWhere(getOwner(req))] },
  })

  if (!session) {
    throw new NotFound(req.t)
  }

  return session.documentID && session.status === 'pending'
    ? reconcileClaimedObject({ req, session })
    : session
}

const assertResumable = ({ session }: { session: UploadSessionDoc }) => {
  if (session.status !== 'pending' && session.status !== 'active') {
    throw new APIError(`This upload is ${session.status}.`, 409)
  }

  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    throw new APIError('This upload has expired.', 410)
  }
}

const getInitiatedStorage = ({ session }: { session: UploadSessionDoc }) => {
  const { object, providerState } = session.storage

  if (!object || !providerState) {
    throw new APIError('Upload storage has not been initiated.', 409)
  }

  return { object, providerState }
}

/**
 * Starts the provider upload once, after an initiation on create failed temporarily. The lease is
 * taken here so concurrent instruction requests cannot each start a provider upload.
 */
const ensureInitiated = async ({
  req,
  segmented,
  session,
}: {
  req: PayloadRequest
  segmented: SegmentedUploadCapability
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  if (session.storage.object) {
    return session
  }

  let leasedSession: UploadSessionDoc

  try {
    leasedSession = await claimLease({ req, session })
  } catch (err) {
    // Another request may have just finished initiating.
    const latestSession = await findOwnedSession({ id: String(session.id), req })

    if (latestSession.storage.object) {
      return latestSession
    }

    throw err
  }

  try {
    leasedSession = await initiateWithUniqueFilename({ req, segmented, session: leasedSession })
  } finally {
    leasedSession = await updateSession({
      data: { finalizingUntil: null },
      req,
      session: leasedSession,
    })
  }

  return leasedSession
}

/**
 * Filenames are checked before they are reserved, so two sessions starting at the same moment can
 * pick the same one. The unique reservation key rejects the second, which gives its provider
 * upload up and picks again; the first session's name is now visible to the filename check.
 */
const initiateWithUniqueFilename = async ({
  req,
  segmented,
  session,
}: {
  req: PayloadRequest
  segmented: SegmentedUploadCapability
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  for (let attempt = 1; ; attempt++) {
    const { object, providerState } = await segmented.initiate({
      collectionSlug: session.collectionSlug,
      docPrefix: session.storage.docPrefix,
      filename: session.file.filename,
      mimeType: session.file.mimeType,
      req,
    })

    const reservedFilename = path.posix.basename(object.storageFilePath)

    try {
      return await updateSession({
        data: {
          error: null,
          reservationKey: getReservationKey({
            collectionSlug: session.collectionSlug,
            reservedFilename,
          }),
          reservedFilename,
          storage: { ...session.storage, object, providerState },
        },
        req,
        session,
      })
    } catch (err) {
      await segmented.abort({ object, providerState, req })

      if (!(err instanceof ValidationError) || attempt >= MAX_FILENAME_RESERVATION_ATTEMPTS) {
        throw err
      }
    }
  }
}

/** Without a filename, returns a unique placeholder for a session that holds no name. */
const getReservationKey = ({
  collectionSlug,
  reservedFilename,
}: {
  collectionSlug?: string
  reservedFilename?: string
} = {}): string =>
  collectionSlug && reservedFilename
    ? `${collectionSlug}/${reservedFilename}`
    : `unreserved/${crypto.randomUUID()}`

/**
 * Takes an exclusive, time-limited lease on the session so concurrent or retried initiations
 * and completions cannot both run. An expired lease from a crashed request can be taken over.
 */
const claimLease = async ({
  documentSavePending,
  req,
  session,
}: {
  documentSavePending?: boolean
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  const claimedSession = await tryClaimLease({ documentSavePending, req, session })

  if (!claimedSession) {
    throw new APIError('Another request is already working on this upload. Try again shortly.', 409)
  }

  return claimedSession
}

/** Like `claimLease`, but returns `null` when the lease is held or the session is no longer resumable. */
const tryClaimLease = async ({
  documentSavePending,
  req,
  session,
}: {
  documentSavePending?: boolean
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<null | UploadSessionDoc> => {
  const now = new Date()

  const claimedSession = await req.payload.db.updateOne({
    collection: slug,
    data: {
      ...(documentSavePending && { storage: { ...session.storage, documentSavePending } }),
      finalizingUntil: new Date(now.getTime() + LEASE_MS).toISOString(),
      lastActivityAt: now.toISOString(),
      status: 'active',
      updatedAt: now.toISOString(),
    },
    options: { atomic: true },
    req,
    where: {
      and: [
        { id: { equals: session.id } },
        { status: { in: ['pending', 'active'] } },
        {
          or: [
            { finalizingUntil: { exists: false } },
            { finalizingUntil: { equals: null } },
            { finalizingUntil: { less_than: now.toISOString() } },
          ],
        },
      ],
    },
  })

  return (claimedSession as null | UploadSessionDoc) ?? null
}

/** Commits the provider upload after confirming every frozen segment has its exact size. */
const commitStorage = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  if (session.storageCompletedAt) {
    return session
  }

  const { segmented } = getSegmentedCollection({ collectionSlug: session.collectionSlug, req })
  // Storage that was never initiated holds no segments yet, so there is nothing to commit.
  const { object, providerState } = getInitiatedStorage({ session })

  const storedSize = await segmented.getStoredSize?.({ object, providerState, req })
  let size: number

  if (typeof storedSize === 'number') {
    // An earlier call committed the object but its response was lost. Only staged segments can be
    // left, so `complete` is not called again. Their cleanup cannot fail the commit, and the late
    // staging cleanup tries again.
    await segmented.cleanupStaging?.({ object, providerState, req }).catch((err: unknown) => {
      req.payload.logger.warn({
        err,
        msg: `Could not remove the staged segments of upload session ${session.id}.`,
      })
    })
    size = storedSize
  } else {
    const reconciled = await segmented.reconcile({ object, providerState, req })
    const missingSegments = getMissingSegments({ reconciled, segments: session.transfer.segments })

    if (missingSegments.length) {
      throw new APIError(
        `Upload is incomplete: ${missingSegments.length} of ${session.transfer.segments.length} segments are missing.`,
        409,
      )
    }

    const result = await segmented.complete({
      object,
      providerState,
      req,
      segments: reconciled,
    })

    // The adapter needs another call to commit. Its progress is kept for that call.
    if (!('size' in result)) {
      return updateSession({
        data: { storage: { ...session.storage, providerState: result.providerState } },
        req,
        session,
      })
    }

    size = result.size
  }

  if (size !== session.file.size) {
    await updateSession({
      data: {
        error: toSessionError({
          err: new Error('Stored object size does not match the declared file size.'),
          retryable: false,
        }),
        reservationKey: getReservationKey(),
        status: 'failed',
      },
      req,
      session,
    })
    throw new APIError('Stored object size does not match the declared file size.', 400)
  }

  return updateSession({
    data: {
      ...scheduleStagingCleanup({ req, session }),
      storageCompletedAt: new Date().toISOString(),
    },
    req,
    session,
  })
}

/**
 * The session record is the durable authority for the reserved object, so a fresh receipt is
 * minted whenever a file reference is needed instead of relying on a short-lived browser copy.
 */
const createFileReference = ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): UploadInstructions['file'] => {
  const { object } = getInitiatedStorage({ session })

  return {
    filename: object.filename,
    mimeType: session.file.mimeType,
    size: session.file.size,
    uploadReference: {
      _objectKey: object._objectKey,
      prefix: object.prefix,
      signedReceipt: createClientUploadReceipt({
        _objectKey: object._objectKey,
        collectionSlug: session.collectionSlug,
        filename: object.filename,
        filePrefix: object.prefix,
        req,
        storageFilePath: object.storageFilePath,
        uploadSessionID: session.id,
      }),
    },
  }
}

/**
 * `_objectKey` is unique per session and persisted on the document, so it identifies the claim.
 * A draft save writes only a version, so versions are checked too before the object is treated
 * as unclaimed and deleted.
 */
const findDocumentByObjectKey = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<{ id: number | string } | null> => {
  if (!session.storage.object) {
    return null
  }

  const { _objectKey } = session.storage.object

  // A transformed main file gets a new key, so the uploaded object is then the retained original.
  const document = await req.payload.db.findOne<{ id: number | string }>({
    collection: session.collectionSlug,
    locale: session.storage.locale,
    req,
    where: {
      or: [
        { _objectKey: { equals: _objectKey } },
        { 'original._objectKey': { equals: _objectKey } },
      ],
    },
  })

  if (document || !req.payload.collections[session.collectionSlug]?.config.versions) {
    return document
  }

  const {
    docs: [version],
  } = await req.payload.db.findVersions<{ id: number | string }>({
    collection: session.collectionSlug,
    limit: 1,
    locale: session.storage.locale,
    pagination: false,
    req,
    where: {
      or: [
        { 'version._objectKey': { equals: _objectKey } },
        { 'version.original._objectKey': { equals: _objectKey } },
      ],
    },
  })

  return version ? { id: version.parent } : null
}

/**
 * Recover a session whose object was saved without recording the completed session. An
 * unfinished localized form update must finish its version and hooks before it can release its target.
 */
const reconcileClaimedObject = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  if (session.documentID && session.status === 'pending') {
    return markCompleted({ documentID: session.documentID, req, session })
  }
  if (
    !session.storageCompletedAt ||
    session.storage.documentSavePending ||
    session.documentID ||
    session.status === 'failed'
  ) {
    return session
  }

  const localizedUpdate =
    session.operation === 'update' &&
    req.payload.collections[session.collectionSlug as CollectionSlug]?.config.upload?.localized
  if (
    localizedUpdate &&
    session.finalizingUntil &&
    session.finalizingUntil > new Date().toISOString()
  ) {
    return session
  }
  const claimedDocument = await findDocumentByObjectKey({ req, session })
  if (!claimedDocument) {
    return session
  }
  // A nontransactional save may expose its file before its version and hooks finish.
  // Claim the same session lease as completion before releasing its target for another editor.
  const owned =
    localizedUpdate && session.status !== 'cancelled'
      ? await tryClaimLease({ req, session })
      : session
  if (owned?.storage.documentSavePending && owned.status === 'active') {
    return updateSession({
      data: { finalizingUntil: null, status: 'pending' },
      req,
      session: owned,
    })
  }
  return owned
    ? markCompleted({ documentID: String(claimedDocument.id), req, session: owned })
    : session
}

const findTargetDocument = async ({
  id,
  req,
  session,
}: {
  id: string
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<Record<string, unknown>> =>
  req.payload.findByID({
    id,
    collection: session.collectionSlug,
    overrideAccess: false,
    req,
    user: req.user,
  }) as Promise<Record<string, unknown>>

export async function assertNoCompetingUploadSession({
  id,
  collection,
  req,
  startingSession = false,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
  startingSession?: boolean
}): Promise<void> {
  if (!collection.upload?.localized || !collection.upload.uploadInstructions?.segmented) {
    return
  }
  const uploadSessionID = startingSession
    ? undefined
    : documentUploadSessionID({
        key: getDocumentUploadKey({ id, collection, req }),
        req,
        verifiedID: getVerifiedProviderOriginal({ file: req.file, req })?.uploadSessionID,
      })
  const { docs } = await req.payload.db.find<UploadSessionDoc>({
    collection: slug,
    limit: 0,
    pagination: false,
    req,
    where: {
      and: [
        { collectionSlug: { equals: collection.slug } },
        { operation: { equals: 'update' } },
        { targetID: { equals: String(id) } },
        { status: { in: ['active', 'pending'] } },
        ...(uploadSessionID === undefined ? [] : [{ id: { not_equals: uploadSessionID } }]),
      ],
    },
  })
  const now = new Date().toISOString()
  for (const session of docs) {
    if (session.expiresAt <= now && (!session.finalizingUntil || session.finalizingUntil <= now)) {
      if (!startingSession) {
        continue
      }
      await sweepSession({ req, session })
      const current = await req.payload.db.findOne<UploadSessionDoc>({
        collection: slug,
        req,
        where: { id: { equals: session.id } },
      })
      if (!current || (current.status !== 'pending' && current.status !== 'active')) {
        continue
      }
    } else if (
      session.storageCompletedAt &&
      (session.documentID || !session.storage.documentSavePending) &&
      (!session.finalizingUntil || session.finalizingUntil <= now)
    ) {
      if (startingSession) {
        if ((await reconcileClaimedObject({ req, session })).status === 'completed') {
          continue
        }
      } else if (session.documentID || (await findDocumentByObjectKey({ req, session }))) {
        continue
      }
    }
    throw new APIError(req.t('error:uploadSessionBusy'), 409)
  }
}

const endedSessionData = () => ({
  finalizingUntil: null,
  intent: null,
  reservationKey: getReservationKey(),
})

const completedSessionData = ({ documentID }: { documentID: string }) => ({
  ...endedSessionData(),
  completedAt: new Date().toISOString(),
  documentID,
  error: null,
  status: 'completed',
})

async function completeFormSave({
  documentID,
  req,
  session,
}: {
  documentID: string
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<void> {
  try {
    await updateFormSaveLease({ data: completedSessionData({ documentID }), req, session })
  } catch (err) {
    // Completion may have committed even though the adapter reported an error.
    const recorded = await findOwnedSession({ id: String(session.id), req })
    if (recorded.status === 'completed' && recorded.documentID === documentID) {
      return
    }
    if (err instanceof APIError && err.status === 409) {
      throw err
    }
    // The document, version and hooks have finished. Only the session write needs retrying.
    await updateFormSaveLease({
      data: { documentID, finalizingUntil: null, status: 'pending' },
      req,
      session,
    })
    req.payload.logger.warn({ err, msg: 'Recorded the saved document for upload session recovery' })
  }
}

const markCompleted = ({
  documentID,
  req,
  session,
}: {
  documentID: string
  req: PayloadRequest
  session: UploadSessionDoc
}) => updateSession({ data: completedSessionData({ documentID }), req, session })

/** Releases the lease, drops the stored intent and frees the reserved filename. */
const endSession = ({ data, req, session }: SessionUpdate) =>
  updateSession({ data: { ...data, ...endedSessionData() }, req, session })

const sweepSession = async ({
  req,
  session: doc,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<void> => {
  let session = doc

  try {
    session = await reconcileClaimedObject({ req, session })

    if (session.status === 'completed') {
      return
    }

    if (session.status === 'pending' || session.status === 'active') {
      // A completion running past expiry finishes first; a later sweep picks the session up.
      const leasedSession = await tryClaimLease({ req, session })

      if (!leasedSession) {
        return
      }

      session = await endSession({
        data: {
          cancelledAt: new Date().toISOString(),
          cancelReason: 'expired',
          status: 'cancelled',
        },
        req,
        session: leasedSession,
      })
    }

    await cleanupSessionStorage({ req, session })
  } catch (err) {
    req.payload.logger.error({ err, msg: `Failed to clean up upload session ${doc.id}` })

    if (session.status === 'cancelled' || session.status === 'failed') {
      await recordError({ error: toSessionError({ err }), req, session }).catch(() => undefined)
    }
  }
}

const cleanupSessionStorage = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  // A form may still save a file reference this session handed out. The sweep retries once they
  // expire, after first checking whether a document claimed the object.
  if (hasValidFileReferences({ session })) {
    return session
  }

  const segmented =
    req.payload.collections[session.collectionSlug]?.config.upload?.uploadInstructions?.segmented

  let cleanupSession = session

  if (segmented && session.storage.object && session.storage.providerState) {
    const claimedSession = await tryClaimCleanup({ req, session })

    // A save holds the object, or another cleanup is running. A later sweep tries again.
    if (!claimedSession) {
      return session
    }

    cleanupSession = claimedSession

    // A failed form may already have written the file to the document without its version.
    if (
      !cleanupSession.storage.documentSavePending ||
      !(await findDocumentByObjectKey({ req, session: cleanupSession }))
    ) {
      await segmented.abort({ ...getInitiatedStorage({ session: cleanupSession }), req })
    }
  }

  return updateSession({
    data: {
      cleanupCompletedAt: new Date().toISOString(),
      finalizingUntil: null,
      ...scheduleStagingCleanup({ req, session: cleanupSession }),
    },
    req,
    session: cleanupSession,
  })
}

/**
 * Claims a cancelled or failed session before its stored object is deleted. Fails while file
 * references are valid, which a save renews with `holdUploadSessionObject` when it checks one, so
 * the two never both succeed. A claim left by a failed cleanup expires like any other lease.
 */
const tryClaimCleanup = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<null | UploadSessionDoc> => {
  const now = new Date()

  const claimedSession = await req.payload.db.updateOne({
    collection: slug,
    data: {
      finalizingUntil: new Date(now.getTime() + LEASE_MS).toISOString(),
      updatedAt: now.toISOString(),
    },
    options: { atomic: true },
    req,
    where: {
      and: [
        { id: { equals: session.id } },
        { status: { in: ['cancelled', 'failed'] } },
        { cleanupCompletedAt: { exists: false } },
        {
          or: [
            { fileReferencesValidUntil: { exists: false } },
            { fileReferencesValidUntil: { equals: null } },
            { fileReferencesValidUntil: { less_than: now.toISOString() } },
          ],
        },
        {
          or: [
            { finalizingUntil: { exists: false } },
            { finalizingUntil: { equals: null } },
            { finalizingUntil: { less_than: now.toISOString() } },
          ],
        },
      ],
    },
  })

  return (claimedSession as null | UploadSessionDoc) ?? null
}

/**
 * Schedules the late staging cleanup for a session that just completed storage or ended. None is
 * scheduled when its adapter has no `cleanupStaging` or the session never started a provider upload.
 */
const scheduleStagingCleanup = ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Pick<UploadSessionDoc, 'stagingCleanupAttempts' | 'stagingCleanupDueAt'> => {
  const segmented =
    req.payload.collections[session.collectionSlug]?.config.upload?.uploadInstructions?.segmented

  if (!segmented?.cleanupStaging || !session.storage.object || !session.storage.providerState) {
    return { stagingCleanupAttempts: null, stagingCleanupDueAt: null }
  }

  return {
    stagingCleanupAttempts: 0,
    stagingCleanupDueAt: new Date(Date.now() + LATE_SEGMENT_WINDOW_MS).toISOString(),
  }
}

/**
 * Runs the adapter's `cleanupStaging` once its due time passed. The claim moves the due time
 * forward by a lease, so concurrent sweeps do not both run it and a failed run is retried later,
 * up to `MAX_STAGING_CLEANUP_ATTEMPTS` times.
 */
const cleanupLateStaging = async ({
  req,
  session,
}: {
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<void> => {
  const now = new Date()
  const attempt = (session.stagingCleanupAttempts ?? 0) + 1

  const claimedSession = (await req.payload.db.updateOne({
    collection: slug,
    data: {
      stagingCleanupAttempts: attempt,
      stagingCleanupDueAt: new Date(now.getTime() + LEASE_MS).toISOString(),
      updatedAt: now.toISOString(),
    },
    options: { atomic: true },
    req,
    where: {
      and: [
        { id: { equals: session.id } },
        { stagingCleanupDueAt: { less_than: now.toISOString() } },
        // Another sweep may have attempted it since this one read the session.
        typeof session.stagingCleanupAttempts === 'number'
          ? { stagingCleanupAttempts: { equals: session.stagingCleanupAttempts } }
          : {
              or: [
                { stagingCleanupAttempts: { exists: false } },
                { stagingCleanupAttempts: { equals: null } },
              ],
            },
      ],
    },
  })) as null | UploadSessionDoc

  if (!claimedSession) {
    return
  }

  try {
    const segmented =
      req.payload.collections[claimedSession.collectionSlug]?.config.upload?.uploadInstructions
        ?.segmented

    if (
      segmented?.cleanupStaging &&
      claimedSession.storage.object &&
      claimedSession.storage.providerState
    ) {
      await segmented.cleanupStaging({ ...getInitiatedStorage({ session: claimedSession }), req })
    }

    await updateSession({ data: { stagingCleanupDueAt: null }, req, session: claimedSession })
  } catch (err) {
    if (attempt < MAX_STAGING_CLEANUP_ATTEMPTS) {
      req.payload.logger.error({
        err,
        msg: `Failed to clean up staged segments of upload session ${claimedSession.id}. A later sweep retries.`,
      })

      return
    }

    req.payload.logger.error({
      err,
      msg: `Failed to clean up staged segments of upload session ${claimedSession.id} ${attempt} times. Its staged segments stay in storage.`,
    })

    await updateSession({ data: { stagingCleanupDueAt: null }, req, session: claimedSession })
  }
}

const hasValidFileReferences = ({ session }: { session: UploadSessionDoc }): boolean =>
  Boolean(
    session.fileReferencesValidUntil &&
    new Date(session.fileReferencesValidUntil).getTime() > Date.now(),
  )

/**
 * A committed object holds every segment, even once the provider has forgotten the upload that
 * confirmed them (S3 lists no parts for a completed multipart upload).
 */
const reconcileSegments = async ({
  object,
  providerState,
  req,
  segmented,
  session,
}: {
  object: ReservedObject
  providerState: ProviderState
  req: PayloadRequest
  segmented: SegmentedUploadCapability
  session: UploadSessionDoc
}): Promise<ReconciledSegments> => {
  const storedSize = await segmented.getStoredSize?.({ object, providerState, req })

  if (typeof storedSize === 'number') {
    return session.transfer.segments.map(({ end, number, start }) => ({
      number,
      size: end - start,
    }))
  }

  return segmented.reconcile({ object, providerState, req })
}

const getMissingSegments = ({
  reconciled,
  segments,
}: {
  reconciled: { number: number; size: number }[]
  segments: UploadSegment[]
}): UploadSegment[] => {
  const confirmedSizes = new Map(reconciled.map(({ number, size }) => [number, size]))

  return segments.filter(
    (segment) => confirmedSizes.get(segment.number) !== segment.end - segment.start,
  )
}

type SessionUpdate = {
  data: Record<string, unknown>
  req: PayloadRequest
  session: UploadSessionDoc
}

/** Other requests must see the form lease independently of the document transaction. */
const updateFormSaveLease = ({ data, req, session }: SessionUpdate) => {
  const leaseReq = isolateObjectProperty(req, 'transactionID')
  delete leaseReq.transactionID
  return updateSession({
    data,
    req: leaseReq,
    session,
    where: {
      and: [
        { id: { equals: session.id } },
        { finalizingUntil: { equals: session.finalizingUntil } },
      ],
    },
  })
}

const updateSession = async ({
  data,
  req,
  session,
  where,
}: { where?: Where } & SessionUpdate): Promise<UploadSessionDoc> => {
  const updatedSession = await req.payload.db.updateOne({
    ...(where ? { options: { atomic: true }, where } : { id: session.id }),
    collection: slug,
    data: {
      ...data,
      // A terminal session releases its target in the same database write as its status.
      ...(session.activeTarget &&
      (data.status === 'completed' || data.status === 'cancelled' || data.status === 'failed')
        ? { activeTarget: getReservationKey() }
        : {}),
      updatedAt: new Date().toISOString(),
    },
    req,
  })

  if (!updatedSession) {
    throw new APIError(req.t('error:uploadSessionBusy'), 409)
  }
  return updatedSession as UploadSessionDoc
}

/** Writes only while the session is still pending or active, so a concurrent cancel or completion is never undone. */
const updateResumableSession = async ({
  data,
  req,
  session,
}: {
  data: Record<string, unknown>
  req: PayloadRequest
  session: UploadSessionDoc
}): Promise<UploadSessionDoc> => {
  const updatedSession = await req.payload.db.updateOne({
    collection: slug,
    data: { ...data, updatedAt: new Date().toISOString() },
    options: { atomic: true },
    req,
    where: {
      and: [{ id: { equals: session.id } }, { status: { in: ['pending', 'active'] } }],
    },
  })

  if (!updatedSession) {
    throw new APIError('This upload is no longer active.', 409)
  }

  return updatedSession as UploadSessionDoc
}

const recordError = ({
  error,
  req,
  session,
}: {
  error: UploadSessionError
  req: PayloadRequest
  session: UploadSessionDoc
}) =>
  updateSession({
    data: { error: { ...error, attempts: (session.error?.attempts ?? 0) + 1 } },
    req,
    session,
  })

/** Keeps only a message. Provider URLs, credentials and state never reach the record. */
const toSessionError = ({
  err,
  retryable = true,
}: {
  err: unknown
  retryable?: boolean
}): UploadSessionError => ({
  attempts: 1,
  message: err instanceof APIError ? err.message : 'The upload could not be completed.',
  retryable,
})

const toClientSession = ({
  reconciled,
  session,
}: {
  reconciled?: { number: number; size: number }[]
  session: UploadSessionDoc
}): ClientUploadSession => {
  const { segments } = session.transfer
  // Without reconciliation, no segment is known to be complete.
  const missingSegments = new Set(
    reconciled ? getMissingSegments({ reconciled, segments }) : segments,
  )
  const completedSegments = segments
    .filter((segment) => !missingSegments.has(segment))
    .map(({ number }) => number)

  return {
    id: session.id,
    cancelReason: session.cancelReason,
    collectionSlug: session.collectionSlug,
    completedSegments,
    documentID: session.documentID,
    error: session.error,
    expiresAt: session.expiresAt,
    file: {
      ...session.file,
      filename: session.storage.object?.filename ?? session.file.filename,
    },
    hasIntent: Boolean(session.intent),
    isStorageComplete: Boolean(session.storageCompletedAt),
    ...(session.storage.locale && { locale: session.storage.locale }),
    lastActivityAt: session.lastActivityAt,
    operation: session.operation,
    status: session.status,
    targetID: session.targetID,
    transfer: session.transfer,
  }
}
