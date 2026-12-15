import fs from 'node:fs/promises'
import path from 'node:path'

import type { BaseDatabaseAdapter } from '../../database/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { FileToSave } from '../types.js'

import { APIError } from '../../errors/APIError.js'
import { hasActiveTransaction, initTransaction } from '../../utilities/initTransaction.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'

export type StagedObject = {
  key: string
  remove: () => Promise<void>
}

type ReconcileStagedFiles = (args: {
  objects: StagedObject[]
  req: PayloadRequest
}) => Promise<void>

type Attempt = {
  cleanup?: () => Promise<void>
  cleanupStagedAfterWriteFailure?: ReconcileStagedFiles
  req?: PayloadRequest
  shouldCleanupAfterFailure?: boolean
  staged: Map<string, StagedObject>
}

type RequestState = {
  depth: number
  filenames?: Set<string>
  isCommitted: boolean
  pending: Attempt[]
  uploadSessions?: Map<string, number | string>
}

type RunFileOperationPlanArgs<T> = {
  cleanupStagedAfterWriteFailure?: ReconcileStagedFiles
  req: PayloadRequest
  stage: (args: { trackStagedObject: (object: StagedObject) => void }) => Promise<void>
  write: (args: { trackStagedObject: (object: StagedObject) => void }) => Promise<T>
}

const requests = new WeakMap<Partial<PayloadRequest>, RequestState>()
const requestOwners = new WeakMap<Partial<PayloadRequest>, PayloadRequest>()

/** Same-transaction request proxies must finish their files with the owning request. */
export const shareFileOperationScope = ({
  owner,
  req,
}: {
  owner: PayloadRequest
  req: PayloadRequest
}): void => {
  requestOwners.set(req, requestOwners.get(owner) ?? owner)
}

/** Only complete Payload requests can enter a file operation. */
export function hasFileOperationScope(req?: Partial<PayloadRequest>): req is PayloadRequest {
  return Boolean(req && requests.has(requestOwners.get(req) ?? req))
}

const activeFilenames = new WeakMap<BaseDatabaseAdapter, Set<string>>()
type TransactionFiles = {
  ending: number
  failedWrites: Array<() => Promise<void>>
  filenames: Set<string>
}
const transactionFiles = new WeakMap<BaseDatabaseAdapter, Map<number | string, TransactionFiles>>()

function getTransactionFiles({
  id,
  db,
}: {
  db: BaseDatabaseAdapter
  id: number | string
}): TransactionFiles | undefined {
  let transactions = transactionFiles.get(db)
  const existing = transactions?.get(id)
  if (existing) {
    return existing
  }
  if (db.sessions && !db.sessions[id]) {
    return
  }
  if (!transactions) {
    transactions = new Map()
    transactionFiles.set(db, transactions)
  }
  const files: TransactionFiles = { ending: 0, failedWrites: [], filenames: new Set() }
  transactions.set(id, files)
  return files
}

/** Keep simultaneous allocations on this instance from choosing the same public file URL. */
export function tryReserveUploadFilename({
  key,
  req,
}: {
  key: string
  req: PayloadRequest
}): boolean {
  let active = activeFilenames.get(req.payload.db)
  if (!active) {
    active = new Set()
    activeFilenames.set(req.payload.db, active)
  }
  if (active.has(key)) {
    return false
  }
  active.add(key)
  const state = getRequestState({ req })
  state.filenames ??= new Set()
  state.filenames.add(key)
  return true
}

// An afterChange hook in the same save may update the document after req.file has been cleared.
export function documentUploadSessionID({
  key,
  req,
  verifiedID,
}: {
  key: string
  req: PayloadRequest
  verifiedID?: number | string
}): number | string | undefined {
  const state = requests.get(requestOwners.get(req) ?? req)
  if (verifiedID !== undefined && state) {
    state.uploadSessions ??= new Map()
    state.uploadSessions.set(key, verifiedID)
  }
  return verifiedID ?? state?.uploadSessions?.get(key)
}

function releaseFilenames({ req, state }: { req: PayloadRequest; state: RequestState }): void {
  if (state.filenames) {
    const active = activeFilenames.get(req.payload.db)
    for (const key of state.filenames) {
      active?.delete(key)
    }
    state.filenames.clear()
  }
}

/** A caller-owned transaction can hold filenames across several requests. */
async function keepFilenamesUntilTransactionEnds({
  req,
  state,
}: {
  req: PayloadRequest
  state: RequestState
}): Promise<boolean> {
  const transactionID = await req.transactionID
  if (transactionID == null || state.isCommitted) {
    return false
  }
  const files = getTransactionFiles({ id: transactionID, db: req.payload.db })
  if (!files) {
    return false
  }
  if (state.filenames?.size) {
    for (const key of state.filenames) {
      files.filenames.add(key)
    }
    delete state.filenames
  }
  return true
}

/** Recheck failed file writes and release filenames when the adapter finishes the transaction. */
export function settleUploadFilesOnTransactionEnd({ db }: { db: BaseDatabaseAdapter }): void {
  for (const method of ['commitTransaction', 'rollbackTransaction'] as const) {
    const endTransaction = db[method].bind(db)
    db[method] = async (incomingID) => {
      const id = incomingID instanceof Promise ? await incomingID : incomingID
      // An adapter can remove its session before the database has finished committing.
      const transaction = getTransactionFiles({ id, db })
      if (!transaction) {
        return endTransaction(id)
      }

      // A duplicate commit or rollback can return while the first call still awaits the database.
      transaction.ending++
      let finished = false
      try {
        await endTransaction(id)
        finished = true
      } finally {
        transaction.ending--
        if (
          !transaction.ending &&
          (finished ||
            (db.sessions && !db.sessions[id]) ||
            (!transaction.failedWrites.length && !transaction.filenames.size))
        ) {
          transactionFiles.get(db)!.delete(id)
          try {
            for (const reconcile of transaction.failedWrites) {
              await reconcile()
            }
          } finally {
            const active = activeFilenames.get(db)
            for (const key of transaction.filenames) {
              active?.delete(key)
            }
          }
        }
      }
    }
  }
}

/** Keeps no-transaction cleanup pending until an outer upload operation finishes. */
export const beginFileOperationScope = ({ req }: { req: PayloadRequest }): void => {
  getRequestState({ req }).depth += 1
}

export const completeFileOperationScope = async ({
  req,
}: {
  req: PayloadRequest
}): Promise<void> => {
  const state = requests.get(requestOwners.get(req) ?? req)

  if (!state) {
    return
  }

  state.depth -= 1
  if (state.depth === 0 && !(await keepFilenamesUntilTransactionEnds({ req, state }))) {
    await flushCleanup({ req, state })
  }
}

export const abortFileOperationScope = async ({ req }: { req: PayloadRequest }): Promise<void> => {
  const state = requests.get(requestOwners.get(req) ?? req)

  if (!state) {
    return
  }

  state.depth -= 1
  const transactionID = await req.transactionID
  if (transactionID != null) {
    // If the caller already ended its transaction, the committed references can be checked now.
    const reconcileNow: TransactionFiles['failedWrites'] = []
    const failedWrites =
      getTransactionFiles({ id: transactionID, db: req.payload.db })?.failedWrites ?? reconcileNow
    state.pending = state.pending.filter((attempt) => {
      if (attempt.req !== req || !attempt.cleanupStagedAfterWriteFailure || !attempt.staged.size) {
        return true
      }
      failedWrites.push(() => reconcileAfterTransaction({ attempt, req }))
      return false
    })
    for (const reconcile of reconcileNow) {
      await reconcile()
    }
  }
  if (state.depth === 0 && !(await keepFilenamesUntilTransactionEnds({ req, state }))) {
    await reconcileFailedAttempts({ req, state })
  }
}

/** Runs cleanup after the outer operation and its database transaction succeed. */
export const deferFileCleanup = async ({
  cleanup,
  req,
  shouldCleanupAfterFailure,
}: {
  cleanup: () => Promise<void>
  req: PayloadRequest
  /** Enable only for cleanup that rechecks persisted references before deleting. */
  shouldCleanupAfterFailure?: boolean
}): Promise<void> => {
  const state = getRequestState({ req })
  state.pending.push({ cleanup, shouldCleanupAfterFailure, staged: new Map() })
  if (state.depth === 0 && (!(await hasActiveTransaction({ req })) || state.isCommitted)) {
    await flushCleanup({ req, state })
  }
}

/** Stages owned objects before writing document or version data. */
export const runFileOperationPlan = async <T>({
  cleanupStagedAfterWriteFailure,
  req,
  stage,
  write,
}: RunFileOperationPlanArgs<T>): Promise<T> => {
  const requestState = getRequestState({ req })
  const attempt: Attempt = { cleanupStagedAfterWriteFailure, req, staged: new Map() }
  let hasStartedWrite = false
  let hasSucceeded = false
  const trackStagedObject = createStagedObjectTracker({ attempt })

  requestState.depth += 1

  try {
    await stage({ trackStagedObject })

    hasStartedWrite = true
    const result = await write({ trackStagedObject })

    requestState.pending.push(attempt)
    hasSucceeded = true

    return result
  } catch (err) {
    if (!hasStartedWrite) {
      await compensate({ attempt, req })
    } else if (await hasActiveTransaction({ req })) {
      requestState.pending.push(attempt)
    } else {
      await cleanupStagedObjectsAfterWriteFailure({ attempt, req })
    }

    throw err
  } finally {
    await finishFileOperation({ hasSucceeded, req, state: requestState })
  }
}

/** Creates use the same rollback and outer-scope compensation without an existing document. */
export const runFileCreationPlan = async <T>({
  cleanupStagedAfterWriteFailure,
  req,
  stage,
  write,
}: {
  cleanupStagedAfterWriteFailure?: ReconcileStagedFiles
  req: PayloadRequest
  stage: (args: { trackStagedObject: (object: StagedObject) => void }) => Promise<void>
  write: () => Promise<T>
}): Promise<T> => {
  const requestState = getRequestState({ req })
  const attempt: Attempt = { cleanupStagedAfterWriteFailure, staged: new Map() }
  let hasStartedWrite = false
  let hasSucceeded = false
  const trackStagedObject = createStagedObjectTracker({ attempt })

  requestState.depth += 1

  try {
    await stage({ trackStagedObject })

    hasStartedWrite = true
    const result = await write()

    requestState.pending.push(attempt)
    hasSucceeded = true
    return result
  } catch (err) {
    if (!hasStartedWrite) {
      await compensate({ attempt, req })
    } else if (await hasActiveTransaction({ req })) {
      requestState.pending.push(attempt)
    } else {
      await cleanupStagedObjectsAfterWriteFailure({ attempt, req })
    }
    throw err
  } finally {
    await finishFileOperation({ hasSucceeded, req, state: requestState })
  }
}

/** Writes each planned local object exclusively and registers only completed writes for rollback. */
export const stageLocalUploadFiles = async ({
  files,
  req,
  staticDir,
  trackStagedObject,
}: {
  files: FileToSave[]
  req: PayloadRequest
  staticDir: string
  trackStagedObject: (object: StagedObject) => void
}): Promise<void> => {
  const directory = path.resolve(staticDir)

  for (const file of files) {
    const destination = path.resolve(file.path)
    const key = path.relative(directory, destination)

    if (!key || key.startsWith('..') || path.isAbsolute(key)) {
      throw new Error('Upload destination is outside its storage directory')
    }

    try {
      if ('sourcePath' in file) {
        await fs.copyFile(file.sourcePath, destination, fs.constants.COPYFILE_EXCL)
        trackStagedObject({
          key,
          remove: () => fs.rm(destination, { force: true }),
        })
      } else {
        const handle = await fs.open(destination, 'wx')
        trackStagedObject({
          key,
          remove: () => fs.rm(destination, { force: true }),
        })
        try {
          await handle.writeFile(file.buffer)
        } finally {
          await handle.close()
        }
      }
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'EEXIST') {
        throw new APIError(req.t('error:uploadFilenameBusy'), 409)
      }
      throw err
    }
  }
}

/** Called only after the owning database transaction commits. */
export const commitFileOperations = async ({ req }: { req: PayloadRequest }): Promise<void> => {
  const state = requests.get(requestOwners.get(req) ?? req)

  if (!state) {
    return
  }

  state.isCommitted = true

  if (state.depth === 0) {
    await flushCleanup({ req, state })
  }
}

/** Called only after the owning database transaction rolls back. */
export const rollbackFileOperations = async ({ req }: { req: PayloadRequest }): Promise<void> => {
  const state = requests.get(requestOwners.get(req) ?? req)

  if (!state) {
    return
  }

  requests.delete(requestOwners.get(req) ?? req)
  try {
    for (const attempt of state.pending.reverse()) {
      await compensate({ attempt, req })
    }
  } finally {
    releaseFilenames({ req, state })
  }
}

const getRequestState = ({ req }: { req: PayloadRequest }): RequestState => {
  let state = requests.get(requestOwners.get(req) ?? req)

  if (!state) {
    state = { depth: 0, isCommitted: false, pending: [] }
    requests.set(requestOwners.get(req) ?? req, state)
  }

  return state
}

const createStagedObjectTracker =
  ({ attempt }: { attempt: Attempt }) =>
  (object: StagedObject): void => {
    if (attempt.staged.has(object.key)) {
      throw new Error(`Storage object was staged twice: ${object.key}`)
    }

    attempt.staged.set(object.key, object)
  }

const finishFileOperation = async ({
  hasSucceeded,
  req,
  state,
}: {
  hasSucceeded: boolean
  req: PayloadRequest
  state: RequestState
}): Promise<void> => {
  state.depth -= 1

  if (state.depth === 0) {
    if (hasSucceeded && (!(await hasActiveTransaction({ req })) || state.isCommitted)) {
      await flushCleanup({ req, state })
    } else if (!(await hasActiveTransaction({ req }))) {
      requests.delete(requestOwners.get(req) ?? req)
      releaseFilenames({ req, state })
    }
  }
}

const flushCleanup = async ({
  req,
  state,
}: {
  req: PayloadRequest
  state: RequestState
}): Promise<void> => {
  if ((await hasActiveTransaction({ req })) && !state.isCommitted) {
    return
  }

  requests.delete(requestOwners.get(req) ?? req)

  try {
    for (const attempt of state.pending) {
      await runDeferredCleanup({ attempt, req })
    }
  } finally {
    releaseFilenames({ req, state })
  }
}

const reconcileFailedAttempts = async ({
  req,
  state,
}: {
  req: PayloadRequest
  state: RequestState
}): Promise<void> => {
  requests.delete(requestOwners.get(req) ?? req)

  try {
    for (const attempt of state.pending) {
      await cleanupStagedObjectsAfterWriteFailure({ attempt, req })
      if (attempt.shouldCleanupAfterFailure) {
        await runDeferredCleanup({ attempt, req })
      }
    }
  } finally {
    releaseFilenames({ req, state })
  }
}

const runDeferredCleanup = async ({
  attempt,
  req,
}: {
  attempt: Attempt
  req: PayloadRequest
}): Promise<void> => {
  try {
    await attempt.cleanup?.()
  } catch (err) {
    req.payload.logger.error({ err, msg: 'Failed to clean up an unreferenced upload file' })
  }
}

async function reconcileAfterTransaction({
  attempt,
  req,
}: {
  attempt: Attempt
  req: PayloadRequest
}) {
  const cleanupReq = isolateObjectProperty(req, 'transactionID')
  delete cleanupReq.transactionID
  const { db } = req.payload
  // Read the committed document and versions on the primary, including with read replicas enabled.
  try {
    const ownsTransaction = await initTransaction(cleanupReq)
    await cleanupStagedObjectsAfterWriteFailure({ attempt, req: cleanupReq })
    if (ownsTransaction) {
      await db.commitTransaction(cleanupReq.transactionID!)
    }
  } catch (err) {
    req.payload.logger.error({
      err,
      msg: 'Failed to reconcile staged upload files after a transaction',
    })
    if (cleanupReq.transactionID) {
      await db.rollbackTransaction(cleanupReq.transactionID).catch(() => {})
    }
  }
}

const cleanupStagedObjectsAfterWriteFailure = async ({
  attempt,
  req,
}: {
  attempt: Attempt
  req: PayloadRequest
}): Promise<void> => {
  if (!attempt.cleanupStagedAfterWriteFailure || !attempt.staged.size) {
    return
  }

  try {
    await attempt.cleanupStagedAfterWriteFailure({
      objects: [...attempt.staged.values()].reverse(),
      req,
    })
  } catch (err) {
    req.payload.logger.error({
      err,
      msg: 'Failed to reconcile staged upload files after an operation failure',
    })
  }
}

const compensate = async ({
  attempt,
  req,
}: {
  attempt: Attempt
  req: PayloadRequest
}): Promise<void> => {
  for (const object of [...attempt.staged.values()].reverse()) {
    try {
      await object.remove()
    } catch (err) {
      req.payload.logger.error({
        err,
        msg: `Failed to remove staged upload file ${object.key}`,
      })
    }
  }
}
