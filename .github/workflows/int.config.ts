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
    // Doesn't use the database, so it only needs to run on one.
    { glob: 'test/create-payload-app/**', databases: ['sqlite'] },
  ],
  shards: 3,
})
