import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'

import * as pg from 'drizzle-orm/pg-core'
import * as sqlite from 'drizzle-orm/sqlite-core'

import { buildConfigWithDefaults } from '../../buildConfigWithDefaults.js'
import { databaseAdapter } from '../../databaseAdapter.js'
import { getConfig, seed } from '../getConfig.js'
import { rowIDMigrationAuditTable } from './shared.js'

export default buildConfigWithDefaults({
  suite: 'database',
  seed,
  config: {
    ...getConfig(),
    db: {
      ...databaseAdapter,
      init: ({ payload }) => {
        const adapter = databaseAdapter.init({ payload })

        if (adapter.name === 'sqlite') {
          const sqliteAdapter = adapter as SQLiteAdapter

          sqliteAdapter.afterSchemaInit.push(({ schema }) => {
            const rowID =
              sqliteAdapter.idType === 'number' ? sqlite.integer('row_id') : sqlite.text('row_id')

            schema.tables[rowIDMigrationAuditTable] = sqlite.sqliteTable(rowIDMigrationAuditTable, {
              id: sqlite.integer('id').primaryKey(),
              row_id: rowID
                .notNull()
                .references(() => schema.tables.row_id_storage_items.id, { onDelete: 'cascade' }),
            })

            return schema
          })
        } else if (adapter.name === 'postgres') {
          const postgresAdapter = adapter as PostgresAdapter

          postgresAdapter.afterSchemaInit.push(({ schema }) => {
            const table = postgresAdapter.pgSchema?.table ?? pg.pgTable
            const rowID =
              postgresAdapter.idType === 'uuid' || postgresAdapter.idType === 'uuidv7'
                ? pg.uuid('row_id')
                : pg.integer('row_id')

            schema.tables[rowIDMigrationAuditTable] = table(rowIDMigrationAuditTable, {
              id: pg.integer('id').primaryKey(),
              row_id: rowID
                .notNull()
                .references(() => schema.tables.row_id_storage_items.id, { onDelete: 'cascade' }),
            })

            return schema
          })
        }

        return adapter
      },
    },
  },
})
