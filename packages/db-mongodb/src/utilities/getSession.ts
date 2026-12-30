import type { ClientSession } from 'mongoose'
import type { PayloadRequest } from 'payload'

import { APIError, isolateObjectProperty } from 'payload'

import type { MongooseAdapter } from '../index.js'

/** Requests from `bindToTransaction` */
const boundRequests = new WeakSet<Partial<PayloadRequest>>()

/**
 * Returns a copy of `req` bound to the transaction `transactionID`. Once that transaction has
 * ended, `getSession` throws for the copy instead of returning `undefined`, even if the
 * transaction ID has been removed from `req` by then.
 */
export const bindToTransaction = ({
  req,
  transactionID,
}: {
  req: Partial<PayloadRequest>
  transactionID: number | string
}): Partial<PayloadRequest> => {
  const boundReq = isolateObjectProperty(req, 'transactionID')
  boundReq.transactionID = transactionID
  boundRequests.add(boundReq)
  return boundReq
}

/**
 * returns the session belonging to the transaction of the req.session if exists
 * @returns ClientSession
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

  if (boundRequests.has(req) && !(transactionID && db.sessions[transactionID]?.inTransaction())) {
    throw new APIError('The transaction ended before this operation could run.')
  }

  if (transactionID) {
    const session = db.sessions[transactionID]

    // Defensive check for race conditions where:
    // 1. Session was retrieved from db.sessions
    // 2. Another operation committed/rolled back and ended the session
    // 3. This operation tries to use the now-ended session
    // Note: This shouldn't normally happen as sessions are deleted from db.sessions
    // after commit/rollback, but can occur due to async timing where we hold
    // a reference to a session object that gets ended before we use it.
    if (session && !session.inTransaction()) {
      // Clean up the orphaned session reference
      delete db.sessions[transactionID]
      return undefined
    }

    return session
  }
}
