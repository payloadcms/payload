import { defaultBeginTransaction } from 'payload'

import type { MongooseAdapter } from '../index.js'

/**
 * MongoDB runs transactions only on a replica set. Without one, transactions are turned off,
 * and a warning says so unless the config already turned them off with `transactionOptions: false`.
 */
export const disableTransactionsWithoutReplicaSet = (adapter: MongooseAdapter): void => {
  if (adapter.connection.getClient().options.replicaSet) {
    return
  }

  if (adapter.transactionOptions) {
    adapter.payload.logger.warn(
      'MongoDB is not connected to a replica set, so Payload runs without transactions: if an operation fails part-way, the changes it made before the failure are kept. Connect to a replica set (for example with `replicaSet` in the connection URL), or set `transactionOptions: false` in the adapter to run without transactions and hide this warning.',
    )
  }

  adapter.transactionOptions = false
  adapter.beginTransaction = defaultBeginTransaction()
}
