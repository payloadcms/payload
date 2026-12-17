import type { Destroy } from 'payload'

import type { MongooseAdapter } from './index.js'

export const destroy: Destroy = async function destroy(this: MongooseAdapter, options) {
  if (options?.hotReload) {
    // Mongoose ignores openUri options on a live client. Models read autoIndex here.
    this.connection.config.autoIndex = false
  } else {
    await this.connection.close()
  }

  for (const name of Object.keys(this.connection.models)) {
    this.connection.deleteModel(name)
  }
}
