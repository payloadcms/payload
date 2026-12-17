import type { ClientSession } from 'mongoose'
import type { PayloadRequest } from 'payload'

import { APIError } from 'payload'

import type { MongooseAdapter } from '../index.js'

// A transaction can span several collections. Keep it registered for normal rollback.
const staleSessions = new WeakSet<ClientSession>()
// Locale proxies share transaction state with the original request, but have a different identity.
const staleTransaction = Symbol('staleTransaction')

export function invalidateActiveTransactions(db: MongooseAdapter): void {
  for (const session of Object.values(db.sessions)) {
    staleSessions.add(session)
  }
}

export function assertValidSession({
  req,
  session,
}: {
  req?: { [staleTransaction]?: boolean } & Partial<PayloadRequest>
  session?: ClientSession
}): void {
  const stale = session && staleSessions.has(session)

  if (!stale && req?.[staleTransaction] && session?.inTransaction()) {
    // A retry with a new active transaction can reuse the request.
    delete req[staleTransaction]
  }

  if (stale || req?.[staleTransaction]) {
    if (req) {
      // A nested rollback removes transactionID before the outer operation resumes.
      req[staleTransaction] = true
    }

    throw new APIError(
      'MongoDB collection binding changed during the transaction. Retry the operation.',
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
  if (!req) {
    return
  }

  let transactionID = req.transactionID

  if (transactionID instanceof Promise) {
    transactionID = await req.transactionID
  }

  const session = transactionID ? db.sessions[transactionID] : undefined

  assertValidSession({ req, session })

  if (!transactionID || !session) {
    return
  }

  // Defensive check for race conditions where:
  // 1. Session was retrieved from db.sessions
  // 2. Another operation committed/rolled back and ended the session
  // 3. This operation tries to use the now-ended session
  // Note: This shouldn't normally happen as sessions are deleted from db.sessions
  // after commit/rollback, but can occur due to async timing where we hold
  // a reference to a session object that gets ended before we use it.
  if (!session.inTransaction()) {
    // Clean up the orphaned session reference
    delete db.sessions[transactionID]
    return undefined
  }

  return session
}
