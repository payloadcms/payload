import { createIntConfig } from './utilities/int-matrix.ts'

createIntConfig({
  databases: [
    'mongodb',
    'mongodb-atlas',
    'documentdb',
    'cosmosdb',
    'firestore',
    'postgres',
    'postgres-custom-schema',
    'postgres-uuid',
    'postgres-uuidv7',
    'postgres-read-replica',
    'supabase',
    'sqlite',
    'sqlite-uuid',
    'sqlite-uuidv7',
    'd1',
  ],
  limitedFiles: [
    // Needs `pnpm build:all` output, which int jobs don't wait for. The `tests-create-payload-app`
    // job runs it once after `build`.
    { glob: 'test/create-payload-app/**', databases: [] },
    // Spawns a CLI process per test, which takes about 3 minutes per database. Its
    // database-specific tests split by adapter family (`db: 'mongo'` and `db: 'drizzle'`),
    // so one database per family covers them.
    { glob: 'test/cli/**', databases: ['mongodb', 'postgres', 'sqlite'] },
  ],
  shards: 3,
  shardsByDatabase: {
    // Every D1 query goes through the workerd binding, so the same files take almost twice as
    // long as on SQLite.
    d1: 5,
  },
})
