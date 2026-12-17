import type { Destroy } from 'payload'

import type { MongooseAdapter } from './index.js'

import { invalidateActiveTransactions } from './utilities/getSession.js'

export const destroy: Destroy = async function destroy(this: MongooseAdapter, options) {
  if (options?.hotReload) {
    // A reload can fail after teardown but before the adapter initializes.
    if (this.payload._reload) {
      this.payload._reload.onFailure = () => invalidateActiveTransactions(this)
    }

    // Keep in-flight operations alive. Mongoose ignores openUri options on an open connection,
    // so apply the hot-reload index policy before compiling the new models.
    this.connection.set('autoIndex', false)
  } else {
    await this.connection.close()
  }

  for (const name of Object.keys(this.connection.models)) {
    this.connection.deleteModel(name)
  }
}
