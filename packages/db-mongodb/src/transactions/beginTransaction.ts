import type { TransactionOptions } from 'mongodb'
import type { BeginTransaction } from 'payload'

import { APIError } from 'payload'
import { v4 as uuid } from 'uuid'

import type { MongooseAdapter } from '../index.js'

// @ts-expect-error TransactionOptions isn't compatible with BeginTransaction of the DatabaseAdapter interface.
export const beginTransaction: BeginTransaction = async function beginTransaction(
  this: MongooseAdapter,
  options: TransactionOptions,
) {
  if (!this.connection) {
    throw new APIError('beginTransaction called while no connection to the database exists')
  }

  const client = this.connection.getClient()
  const id = uuid()

  if (!this.sessions[id]) {
    this.sessions[id] = client.startSession()
  }

  const session = this.sessions[id]

  if (session?.inTransaction()) {
    this.payload.logger.warn('beginTransaction called while transaction already exists')

    return id
  }

  session?.startTransaction(options || (this.transactionOptions as TransactionOptions))

  // The server starts a transaction with its first command. When the first commands of an
  // operation run in parallel (field validation and hooks on create read at the same time), one
  // can reach the server before the command that starts the transaction and fail with
  // NoSuchTransaction. One read here starts it before any of them runs.
  const model = this.collections['payload-migrations'] ?? Object.values(this.collections)[0]

  if (session && model) {
    try {
      await model.collection.findOne({}, { projection: { _id: 1 }, session })
    } catch (error) {
      await session.abortTransaction().catch(() => undefined)
      await session.endSession().catch(() => undefined)
      delete this.sessions[id]
      throw error
    }
  }

  return id
}
