import type { PayloadRequest } from '../../types/index.js'
import type { UploadEdits } from '../types.js'

export type UploadSessionStatus = 'active' | 'cancelled' | 'completed' | 'failed' | 'pending'

export type UploadSessionOperation = 'create' | 'update'

export type UploadSessionCancelReason = 'expired' | 'user'

/** Provider limits a segmented upload must respect. Provider limits always win over preferences. */
export type SegmentedUploadLimits = {
  /** Ordered protocols (e.g. GCS resumable) only accept the next byte range, so concurrency is 1. */
  isOrdered?: boolean
  maximumConcurrency: number
  maximumObjectSize: number
  maximumSegmentCount: number
  maximumSegmentSize: number
  minimumSegmentSize: number
  recommendedSegmentSize?: number
  /** Segments must be sized in multiples of this many bytes (the final segment is exempt). */
  segmentSizeGranularity: number
}

export type UploadSegment = {
  /** Exclusive end byte offset. */
  end: number
  /** 1-based, matching S3 part numbers. */
  number: number
  start: number
}

export type UploadSegmentRequest = {
  headers?: Record<string, string>
  method: 'POST' | 'PUT'
  number: number
  url: string
}

/** Which bytes the provider has confirmed, keyed by segment number. Always authoritative. */
export type ReconciledSegments = {
  number: number
  size: number
}[]

export type ReservedObject = {
  _objectKey: string
  filename: string
  prefix: string
  storageFilePath: string
}

/**
 * Adapter-owned, server-only state such as a multipart upload ID or resumable session URL.
 * Never returned to the browser and never logged.
 */
export type ProviderState = Record<string, unknown>

/** The committed object's size, or progress for core to store before `complete` runs again. */
export type SegmentedUploadCompleteResult = { providerState: ProviderState } | { size: number }

/**
 * Optional storage-adapter capability for native multipart or resumable uploads. Every method
 * runs on the server after core has authenticated the request and verified session ownership
 * and collection access.
 */
export type SegmentedUploadCapability = {
  abort: (args: {
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
  }) => Promise<void>
  /**
   * Throws when the adapter refuses client uploads for this request, e.g. its `clientUploads.access`
   * rule. Runs before a session is persisted and again before every later session action.
   */
  authorize?: (args: { collectionSlug: string; req: PayloadRequest }) => Promise<void> | void
  /**
   * Removes the staged segments of an upload, never its committed object. Core calls it once more
   * after the last segment URL it signed for the session has expired, because a segment sent just
   * before the session ended can still land after `complete` or `abort` cleaned up.
   *
   * Only needed when a segment URL can still write after that cleanup, like signed URLs for staged
   * objects. A part sent to a completed or aborted multipart upload is refused, so S3 leaves this out.
   *
   * Core can call it again after a call that already removed everything, so it must succeed when
   * there are no staged segments left.
   */
  cleanupStaging?: (args: {
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
  }) => Promise<void>
  /**
   * Commits the provider upload and returns the committed object size for verification. With
   * `getStoredSize`, core calls it only while no object is stored, and runs `cleanupStaging` once
   * one is. Without it, core can call it again after the object is committed, so it must then only
   * finish any cleanup.
   *
   * When committing takes more than one request can do, return progress as `providerState` instead.
   * Core stores it, and the browser calls again right away until the size comes back, so move the
   * commit forward on every call. Keep every staged segment until then: core reconciles before each
   * call and refuses to continue while one is missing, and a call may have to start the commit
   * over.
   */
  complete: (args: {
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
    segments: ReconciledSegments
  }) => Promise<SegmentedUploadCompleteResult>
  getSegmentRequests: (args: {
    collectionSlug: string
    expiresIn: number
    mimeType: string
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
    segments: UploadSegment[]
  }) => Promise<UploadSegmentRequest[]>
  /**
   * The size of the committed object, or `null` while there is none. Core asks before it
   * reconciles or completes, so a completion whose response was lost finishes without calling
   * `complete` again, even once the provider no longer reports the uploaded segments. Only report
   * an object that is fully written.
   *
   * Only needed when `reconcile` stops reporting segments once the upload is committed, like S3
   * multipart uploads. Azure keeps the block list on the final blob, so it leaves this out.
   */
  getStoredSize?: (args: {
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
  }) => Promise<null | number>
  /**
   * Starts the provider upload. Throw an `APIError` with a 4xx status for failures a retry cannot
   * fix; core marks the session `failed` so it stops counting against the user's quota.
   */
  initiate: (args: {
    collectionSlug: string
    docPrefix?: string
    filename: string
    mimeType: string
    req: PayloadRequest
  }) => Promise<{ object: ReservedObject; providerState: ProviderState }>
  limits: SegmentedUploadLimits
  reconcile: (args: {
    object: ReservedObject
    providerState: ProviderState
    req: PayloadRequest
  }) => Promise<ReconciledSegments>
}

export type UploadSessionTransferConfig = {
  concurrency?: number
  multipartThreshold?: number
  preferredSegmentSize?: number
  retries?: number
}

export type UploadSessionsConfig = {
  /** @default 7 days */
  expiresIn?: number
  /** Non-terminal sessions allowed per authenticated user. @default 10 */
  maxActive?: number
}

export type UploadSessionError = {
  attempts: number
  message: string
  retryable: boolean
}

/** The shape stored in the internal upload-sessions collection. */
export type UploadSessionDoc = {
  activeTarget?: null | string
  cancelledAt?: null | string
  cancelReason?: null | UploadSessionCancelReason
  cleanupCompletedAt?: null | string
  collectionSlug: string
  completedAt?: null | string
  createdAt: string
  documentID?: null | string
  error?: null | UploadSessionError
  expiresAt: string
  file: {
    filename: string
    lastModified?: number
    mimeType: string
    size: number
  }
  /**
   * When the last file reference handed out for a normal save expires. Until then a form may
   * still save the stored object, so cancellation and expiry keep it.
   */
  fileReferencesValidUntil?: null | string
  /** Exclusive finalization claim; an expired claim may be taken over. */
  finalizingUntil?: null | string
  id: number | string
  /** Document data the user already submitted, kept so a save survives navigation or a reload. */
  intent?: null | UploadSessionIntent
  lastActivityAt: string
  operation: UploadSessionOperation
  ownerCollection: string
  ownerID: string
  /** Unique; see `getReservationKey`. */
  reservationKey: string
  /** The filename this session's object key uses, held until the session ends. */
  reservedFilename?: null | string
  /** Late staging cleanups started since the last one was scheduled. */
  stagingCleanupAttempts?: null | number
  /** When to run the adapter's `cleanupStaging` once more, after the session's segment URLs expire. */
  stagingCleanupDueAt?: null | string
  status: UploadSessionStatus
  storage: {
    /** Only needed until the provider upload is initiated. */
    docPrefix?: string
    /** The form started a document update. A visible file alone cannot prove the update finished. */
    documentSavePending?: boolean
    /** Destination of a localized file, fixed when the upload starts. */
    locale?: string
    object: null | ReservedObject
    providerState: null | ProviderState
  }
  storageCompletedAt?: null | string
  targetID?: null | string
  transfer: {
    concurrency: number
    segments: UploadSegment[]
  }
  updatedAt: string
}

/**
 * Request options of the original save that are not part of the document data. A normal save
 * sends them in the query string; a save finished from the session applies them the same way.
 */
export type UploadSessionSaveOptions = {
  fallbackLocale?: string
  locale?: string
  publishAllLocales?: boolean
  /** Crop, focal point and resize edits made in the Admin before saving. */
  uploadEdits?: UploadEdits
}

export type UploadSessionIntent = {
  data: Record<string, unknown>
  draft?: boolean
  options?: UploadSessionSaveOptions
  submittedAt: string
}

/**
 * Returned with a 202 while the provider is still committing the upload in steps. Call the same
 * endpoint again to continue.
 */
export type UploadSessionCommittingResult = { committing: true; session: ClientUploadSession }

/** The browser-safe projection. Storage state and provider credentials are never included. */
export type ClientUploadSession = {
  completedSegments: number[]
  file: UploadSessionDoc['file']
  /** Whether submitted document data is waiting for the upload to finish. */
  hasIntent: boolean
  isStorageComplete: boolean
  locale?: string
} & Pick<
  UploadSessionDoc,
  | 'cancelReason'
  | 'collectionSlug'
  | 'documentID'
  | 'error'
  | 'expiresAt'
  | 'id'
  | 'lastActivityAt'
  | 'operation'
  | 'status'
  | 'targetID'
  | 'transfer'
>
