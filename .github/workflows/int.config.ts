import { createIntConfig } from './utilities/int-matrix.ts'

// Vitest discovers new *int.spec.ts files automatically. Use limitedFiles to restrict databases
// or require a build. Inspect the resulting jobs with `node .github/workflows/int.config.ts`.
createIntConfig({
  databases: [
    'mongodb',
    'mongodb-uuid',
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
  // If one file consistently slows a shard, map its database to the full repo-relative path.
  // Each entry adds a runner without a build, Redis or storage emulators.
  dedicatedFiles: {
    d1: 'test/database/row-id-migration.int.spec.ts',
    // The CLI also runs on MongoDB through a regular shard, as allowed by limitedFiles below.
    postgres: 'test/cli/int.spec.ts',
    sqlite: 'test/cli/int.spec.ts',
  },
  limitedFiles: [
    // Doesn't use the database, so it only needs to run on one. It packs the packages, which needs
    // `pnpm build:all` output.
    { glob: 'test/create-payload-app/**', databases: ['sqlite'], needsBuild: true },
    // Spawns a CLI process per test, which takes about 3 minutes per database. Its
    // database-specific tests split by adapter family (`db: 'mongo'` and `db: 'drizzle'`),
    // so one database per family covers them.
    { glob: 'test/cli/**', databases: ['mongodb', 'postgres', 'sqlite'] },
  ],
  // Every D1 query goes through the workerd binding, so the same files take almost twice as long
  // as on SQLite.
  shards: ({ db }) => (db === 'd1' ? 6 : 3),
})
