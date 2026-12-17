import type { CommitTransaction } from 'payload'

import { APIError } from 'payload'

import type { MongooseAdapter } from '../index.js'

import { assertValidSession } from '../utilities/getSession.js'

export const commitTransaction: CommitTransaction = async function commitTransaction(
  this: MongooseAdapter,
  incomingID,
) {
  // A nested rollback removes the ID from the shared request before its owner commits.
  if (incomingID === undefined && this.transactionOptions) {
    throw new APIError('Cannot commit a MongoDB transaction that was rolled back.')
  }

  const transactionID = incomingID instanceof Promise ? await incomingID : incomingID

  if (!this.sessions[transactionID]) {
    return
  }

  if (!this.sessions[transactionID]?.inTransaction()) {
    // Clean up the orphaned session reference
    delete this.sessions[transactionID]
    return
  }

  const session = this.sessions[transactionID]

  try {
    this.payload?._reload?.check()
    assertValidSession({ session })
  } catch (error) {
    await this.rollbackTransaction(transactionID)
    throw error
  }

  // Delete from registry FIRST to prevent race conditions
  // This ensures other operations can't retrieve this session while we're ending it
  delete this.sessions[transactionID]

  await session.commitTransaction()
  try {
    await session.endSession()
  } catch (_) {
    // ending sessions is only best effort and won't impact anything if it fails since the transaction was committed
  }
}
