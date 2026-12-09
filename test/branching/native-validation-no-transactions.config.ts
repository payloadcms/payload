import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sqliteAdapter } from '@payloadcms/db-sqlite'

import { defaultPostgresUrl, getCurrentDatabaseAdapter } from '../dbAdapters.js'
import { getNativeValidationConfig } from './getNativeValidationConfig.js'

function getDatabaseWithoutTransactions() {
  switch (getCurrentDatabaseAdapter()) {
    case 'mongodb':
      return mongooseAdapter({
        ensureIndexes: true,
        transactionOptions: false,
        url:
          process.env.MONGODB_URL ||
          process.env.DATABASE_URL ||
          'mongodb://payload:payload@localhost:27018/payload?authSource=admin&directConnection=true&replicaSet=rs0',
      })
    case 'postgres':
      return postgresAdapter({
        pool: {
          connectionString:
            process.env.POSTGRES_URL || process.env.DATABASE_URL || defaultPostgresUrl,
        },
        transactionOptions: false,
      })
    case 'sqlite':
      return sqliteAdapter({
        autoIncrement: true,
        client: { url: process.env.SQLITE_URL || process.env.DATABASE_URL || 'file:./payload.db' },
        transactionOptions: false,
      })
    default:
      throw new Error('This suite requires MongoDB, PostgreSQL or SQLite.')
  }
}

export default getNativeValidationConfig({
  db: getDatabaseWithoutTransactions(),
  useDefaultWriteAccess: true,
})
