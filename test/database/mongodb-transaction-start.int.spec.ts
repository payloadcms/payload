import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite(
  'database - mongodb transaction start',
  { config: './config.ts', db: (adapter) => adapter.startsWith('mongodb') },
  () => {
    test('should run the first commands of a transaction in parallel', async ({ payload }) => {
      for (let attempt = 0; attempt < 20; attempt++) {
        const transactionID = await payload.db.beginTransaction()

        if (transactionID === null) {
          throw new Error('Expected MongoDB to start a transaction')
        }

        const req = { transactionID }

        // The first commands of a create run at the same time (field validation, hooks).
        const reads = Array.from({ length: 10 }, () =>
          payload.db.find({ collection: 'simple', limit: 1, req, where: {} }),
        )

        await expect(Promise.all(reads)).resolves.toHaveLength(10)
        await payload.db.commitTransaction(transactionID)
      }
    })
  },
)
