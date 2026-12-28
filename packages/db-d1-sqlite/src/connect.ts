import type { DrizzleAdapter } from '@payloadcms/drizzle'
import type { Connect, Migration } from 'payload'

import { pushDevSchema } from '@payloadcms/drizzle'
import {
  createTableRelationsHelpers,
  DefaultLogger,
  extractTablesRelationalConfig,
} from 'drizzle-orm'
import { DrizzleD1Database, SQLiteD1Session } from 'drizzle-orm/d1'

import type { SQLiteD1Adapter } from './types.js'

import { D1Dialect } from './D1Dialect.js'

export const connect: Connect = async function connect(
  this: SQLiteD1Adapter,
  options = {
    hotReload: false,
  },
) {
  const { hotReload } = options

  this.schema = {
    ...this.tables,
    ...this.relations,
  }

  try {
    const logger = this.logger || false
    const readReplicas = this.readReplicas

    let binding = this.binding

    if (readReplicas && readReplicas === 'first-primary') {
      // @ts-expect-error - need to have types that support withSession binding from D1
      binding = this.binding.withSession('first-primary')
    }

    // The drizzle() factory hardcodes SQLiteAsyncDialect.
    const dialect = new D1Dialect()
    const { tableNamesMap, tables } = extractTablesRelationalConfig(
      this.schema,
      createTableRelationsHelpers,
    )
    const schema = { fullSchema: this.schema, schema: tables, tableNamesMap }
    const session = new SQLiteD1Session(binding, dialect, schema, {
      logger: logger === true ? new DefaultLogger() : logger || undefined,
    })
    this.drizzle = Object.assign(new DrizzleD1Database('async', dialect, session, schema), {
      $client: binding,
    })
    this.client = this.drizzle.$client as any

    if (!hotReload) {
      if (process.env.PAYLOAD_DROP_DATABASE === 'true') {
        this.payload.logger.info(`---- DROPPING TABLES ----`)
        await this.dropDatabase({ adapter: this })
        this.payload.logger.info('---- DROPPED TABLES ----')
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    this.payload.logger.error({ err, msg: `Error: cannot connect to SQLite: ${message}` })
    if (typeof this.rejectInitializing === 'function') {
      this.rejectInitializing()
    }
    console.error(err)
    throw new Error(`Error: cannot connect to SQLite: ${message}`)
  }

  // Only push schema if not in production
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.PAYLOAD_MIGRATING !== 'true' &&
    this.push !== false
  ) {
    await pushDevSchema(this as unknown as DrizzleAdapter)
  }

  if (typeof this.resolveInitializing === 'function') {
    this.resolveInitializing()
  }

  if (process.env.NODE_ENV === 'production' && this.prodMigrations) {
    await this.migrate({ migrations: this.prodMigrations as Migration[] })
  }
}
