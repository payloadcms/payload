import type { ClientSession } from 'mongoose'
import type { PayloadRequest } from 'payload'

import { APIError } from 'payload'

import type { MongooseAdapter } from '../index.js'

// Keep stale sessions registered until their owners roll them back.
const staleSessions = new WeakSet<ClientSession>()

export function invalidateActiveTransactions(db: MongooseAdapter): void {
  for (const session of Object.values(db.sessions)) {
    staleSessions.add(session)
  }
}

export function isStaleSession(session: ClientSession): boolean {
  return staleSessions.has(session)
}

export function assertValidSession(session: ClientSession): void {
  if (isStaleSession(session)) {
    throw new APIError(
      'MongoDB collection binding changed or a model rebuild failed during the transaction. Retry the operation.',
    )
  }
}

/**
 * Resolve the request's transaction and reject stale work after a model change.
 *
 * @returns The active MongoDB session, if any.
 */
export async function getSession(
  db: MongooseAdapter,
  req?: Partial<PayloadRequest>,
): Promise<ClientSession | undefined> {
  const id = req?.transactionID
  const transactionID = id instanceof Promise ? await id : id

  if (!transactionID) {
    db.payload._reload?.check()
    if (req?._transactionError) {
      throw req._transactionError
    }
    return
  }

  try {
    db.payload._reload?.check()
    const session = db.sessions[transactionID]
    if (!session?.inTransaction()) {
      delete db.sessions[transactionID]
      throw new APIError('MongoDB transaction is no longer active.')
    }

    assertValidSession(session)
    return session
  } catch (error) {
    // Nested rollback clears the shared ID before the owner resumes.
    if (req && error instanceof Error) {
      req._transactionError = error
    }
    throw error
  }
}
