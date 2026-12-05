import type { Init } from 'payload'

import type { BasePostgresAdapter } from './types.js'

import {
  addMissingTablesToRelations,
  buildDrizzleRelations,
} from '../schema/buildDrizzleRelations.js'
import { buildRawSchema } from '../schema/buildRawSchema.js'
import { checkTruncatedIdentifiers } from '../utilities/checkTruncatedIdentifiers.js'
import { executeSchemaHooks } from '../utilities/executeSchemaHooks.js'
import { warnRenamedSubTables } from '../utilities/warnRenamedSubTables.js'
import { warnSharedTableNames } from '../utilities/warnSharedTableNames.js'
import { buildDrizzleTable } from './schema/buildDrizzleTable.js'
import { setColumnID } from './schema/setColumnID.js'

export const init: Init = async function init(this: BasePostgresAdapter) {
  this.rawRelations = {}
  this.rawTables = {}

  buildRawSchema({
    adapter: this,
    setColumnID,
  })

  if (process.env.NODE_ENV !== 'production') {
    warnRenamedSubTables({ adapter: this })
    warnSharedTableNames({ adapter: this })
  }

  await executeSchemaHooks({ type: 'beforeSchemaInit', adapter: this })

  // Warn on identifiers Postgres will truncate past 63 chars; throw only when two collide.
  checkTruncatedIdentifiers({ adapter: this, logWarnings: process.env.NODE_ENV !== 'production' })

  if (this.payload.config.localization) {
    this.enums.enum__locales = this.pgSchema.enum(
      '_locales',
      this.payload.config.localization.locales.map(({ code }) => code) as [string, ...string[]],
    )
  }

  for (const tableName in this.rawTables) {
    buildDrizzleTable({ adapter: this, rawTable: this.rawTables[tableName] })
  }

  buildDrizzleRelations({
    adapter: this,
  })

  await executeSchemaHooks({ type: 'afterSchemaInit', adapter: this })

  addMissingTablesToRelations({ adapter: this })

  this.schema = {
    pgSchema: this.pgSchema,
    ...this.tables,
    ...this.enums,
  }
}
