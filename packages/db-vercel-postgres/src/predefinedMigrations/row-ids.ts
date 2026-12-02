import type { DynamicMigrationTemplate } from 'payload'

import { buildDynamicPredefinedRowIDMigration } from '@payloadcms/drizzle'

export const dynamic: DynamicMigrationTemplate = buildDynamicPredefinedRowIDMigration({
  packageName: '@payloadcms/db-vercel-postgres',
})
